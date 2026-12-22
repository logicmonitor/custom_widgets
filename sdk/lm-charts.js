/**
 * lm-charts.js - Chart helpers for the LogicMonitor custom widget SDK (lm-sdk.js).
 *
 * Optional add-on: load it after lm-sdk.js and it adds "lm.charts" to the global lm and to every instance made
 * with lm.create(). Single file, no build step, ES2017, ASCII only (same rules as lm-sdk.js).
 *
 *   var graph = await lm.getGraphData(deviceId, ddsId, instanceId, graphId, { start: start, end: end });
 *   await lm.charts.timeChart("chart", lm.charts.fromGraphData(graph));
 *
 * Charts are drawn with the portal's own licensed Highcharts (window.parent._Highcharts on a dashboard) when it can
 * be reached and has the series types a chart needs. Otherwise Apache ECharts (https://echarts.apache.org, Apache-2.0) is loaded on first use from a pinned
 * jsDelivr URL. The add-on never downloads Highcharts. Either way, series without their own color use the portal's
 * Highcharts palette (lm.charts.palette()).
 */
(function (root) {
	'use strict';

	var VERSION = '1.0.0';

	var PINNED_ECHARTS_URL = 'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.min.js';

	// handle.refreshEvery() intervals, in milliseconds...
	var DEFAULT_REFRESH_MS = 60000;
	var MIN_REFRESH_MS = 5000;

	var DEFAULT_COLORS = ['#2196F3', '#4CAF50', '#FF9800', '#9C27B0', '#F44336', '#00BCD4', '#795548', '#607D8B', '#CDDC39', '#E91E63'];

	/**
	 * Converts an API value to a finite number, or null for "No Data", NaN, empty and non-numeric values.
	 *
	 * @param {*} value - Value from a LogicMonitor response.
	 * @returns {number|null} Number or null.
	 */
	function toNumber(value) {
		if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
		var n = typeof value === 'number' ? value : parseFloat(value);
		return isFinite(n) ? n : null;
	}

	/**
	 * Converts epoch seconds or milliseconds to milliseconds (values below 1e12 are treated as seconds).
	 *
	 * @param {*} epoch - Epoch value.
	 * @returns {number|null} Milliseconds or null.
	 */
	function toMs(epoch) {
		var n = toNumber(epoch);
		if (n === null || n <= 0) return null;
		return n < 1e12 ? n * 1000 : n;
	}

	function isPlainObject(value) {
		return !!value && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]' &&
			(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
	}

	/**
	 * Deep-merges plain objects. Arrays, DOM elements and other values from the source replace the target's.
	 *
	 * @param {object} target - Base options (not modified).
	 * @param {object} source - Overrides.
	 * @returns {object} Merged copy.
	 */
	function deepMerge(target, source) {
		var out = {};
		Object.keys(target || {}).forEach(function (k) { out[k] = target[k]; });
		Object.keys(source || {}).forEach(function (k) {
			out[k] = isPlainObject(out[k]) && isPlainObject(source[k]) ? deepMerge(out[k], source[k]) : source[k];
		});
		return out;
	}

	function pick(item, mapping, fallbacks) {
		if (typeof mapping === 'function') return mapping(item);
		if (mapping) return item ? item[mapping] : undefined;
		for (var i = 0; i < fallbacks.length; i++) {
			if (item && item[fallbacks[i]] !== undefined && item[fallbacks[i]] !== null && item[fallbacks[i]] !== '') return item[fallbacks[i]];
		}
		return undefined;
	}

	function firstArray(obj, keys) {
		for (var i = 0; i < keys.length; i++) {
			if (obj && Array.isArray(obj[keys[i]])) return obj[keys[i]];
		}
		return null;
	}

	function computeStats(values, index) {
		var min = null;
		var max = null;
		var sum = 0;
		var count = 0;
		var last = null;
		values.forEach(function (row) {
			var v = row[index];
			if (v === null) return;
			min = min === null || v < min ? v : min;
			max = max === null || v > max ? v : max;
			sum += v;
			count++;
			last = v;
		});
		return { min: min, max: max, avg: count ? sum / count : null, last: last };
	}

	function seriesType(lineType) {
		var t = String(lineType || '').toLowerCase();
		if (t.indexOf('stack') !== -1) return 'stack';
		if (t.indexOf('area') !== -1) return 'area';
		return 'line';
	}

	function listOption(value) {
		if (value === undefined || value === null || value === '') return null;
		return (Array.isArray(value) ? value : String(value).split(',')).map(function (v) { return String(v).trim(); }).filter(Boolean);
	}

	/**
	 * Normalizes a color for chart drawing. LogicMonitor returns hex colors without "#" (for example "00D6FF"), which CSS
	 * accepts in quirks-mode pages such as widget iframes, but canvas never does.
	 *
	 * @param {*} color - Color from a LogicMonitor response or a caller.
	 * @returns {string|null} Color with "#" added to bare hex values, or null when empty.
	 */
	function normalizeColor(color) {
		if (color === undefined || color === null) return null;
		var s = String(color).trim();
		if (!s) return null;
		return /^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) ? '#' + s : s;
	}

	var SI_PREFIXES = ['', 'k', 'M', 'G', 'T', 'P', 'E'];

	/**
	 * Formats a value for tooltips and axis labels: SI prefixes from 1000 up (18153745.2064 "bps" becomes
	 * "18.15 Mbps", and without a unit "18.15M"), at most 2 decimals (1 from 100 up), and the unit, if any.
	 *
	 * @param {*} value - Number.
	 * @param {string} [unit] - Unit, such as "bps" or "%".
	 * @param {number} [decimals] - Most decimals to show (default 2, or 1 from 100 up).
	 * @returns {string} Formatted value, or "-" for missing values.
	 */
	function formatValue(value, unit, decimals) {
		var n = toNumber(value);
		if (n === null) return '-';
		var i = 0;
		while (Math.abs(n) >= 1000 && i < SI_PREFIXES.length - 1) {
			n /= 1000;
			i++;
		}
		var most = Math.abs(n) >= 100 ? 1 : 2;
		var limit = toNumber(decimals);
		if (limit !== null) most = Math.min(most, Math.max(0, Math.floor(limit)));
		var text = n.toLocaleString(undefined, { maximumFractionDigits: most });
		var suffix = SI_PREFIXES[i] + (unit || '');
		return text + (unit && unit !== '%' ? ' ' : '') + suffix;
	}

	// ------------------------------------------------------------
	// Adapters (pure)...

	/**
	 * Normalizes lm.getGraphData output (or a graph widget's data) into series and value rows.
	 *
	 * @param {object} graph - Response with timestamps and lines[].
	 * @param {object} [opts] - includeHidden (default false) keeps lines with visible:false.
	 * @returns {{kind: string, title: string, unit: string, series: Array<object>, values: Array<Array>, from: number|null, to: number|null}} Normalized series.
	 */
	function fromGraphData(graph, opts) {
		var o = opts || {};
		var g = graph || {};
		var lines = (Array.isArray(g.lines) ? g.lines : []).filter(function (line) {
			return line && (o.includeHidden || line.visible !== false);
		});
		var values = [];
		(Array.isArray(g.timestamps) ? g.timestamps : []).forEach(function (time, i) {
			var t = toMs(time);
			if (t === null) return;
			var row = [t];
			lines.forEach(function (line) { row.push(toNumber((line.data || [])[i])); });
			values.push(row);
		});
		values.sort(function (a, b) { return a[0] - b[0]; });
		var series = lines.map(function (line, i) {
			var stats = computeStats(values, i + 1);
			return {
				id: String(line.label || line.legend || 'line' + i),
				name: String(line.legend || line.label || 'Line ' + (i + 1)),
				color: normalizeColor(line.color),
				type: seriesType(line.type),
				unit: g.verticalLabel || '',
				min: toNumber(line.min) !== null ? toNumber(line.min) : stats.min,
				max: toNumber(line.max) !== null ? toNumber(line.max) : stats.max,
				avg: toNumber(line.avg) !== null ? toNumber(line.avg) : stats.avg,
				last: stats.last
			};
		});
		return {
			kind: 'series',
			title: g.title || g.name || '',
			unit: g.verticalLabel || '',
			series: series,
			values: values,
			from: toMs(g.startTime) || (values.length ? values[0][0] : null),
			to: toMs(g.endTime) || (values.length ? values[values.length - 1][0] : null)
		};
	}

	/**
	 * Normalizes lm.getInstanceData output (dataPoints, time, values) into the same shape as fromGraphData.
	 *
	 * @param {object} data - Instance data response.
	 * @param {object} [opts] - datapoints (array or comma separated names) to keep, colors (name to color map).
	 * @returns {object} Normalized series (see fromGraphData).
	 */
	function fromInstanceData(data, opts) {
		var o = opts || {};
		var d = data || {};
		var names = Array.isArray(d.dataPoints) ? d.dataPoints : [];
		var wanted = listOption(o.datapoints);
		var indexes = [];
		names.forEach(function (name, i) {
			if (!wanted || wanted.indexOf(name) !== -1) indexes.push(i);
		});
		var times = Array.isArray(d.time) ? d.time : [];
		var rows = Array.isArray(d.values) ? d.values : [];
		var values = [];
		times.forEach(function (time, i) {
			var t = toMs(time);
			if (t === null) return;
			var source = rows[i] || [];
			values.push([t].concat(indexes.map(function (index) { return toNumber(source[index]); })));
		});
		values.sort(function (a, b) { return a[0] - b[0]; });
		var colors = o.colors || {};
		var series = indexes.map(function (index, i) {
			var stats = computeStats(values, i + 1);
			return { id: names[index], name: names[index], color: normalizeColor(colors[names[index]]), type: 'line', unit: '', min: stats.min, max: stats.max, avg: stats.avg, last: stats.last };
		});
		return {
			kind: 'series',
			title: d.dataSourceName || '',
			unit: '',
			series: series,
			values: values,
			from: values.length ? values[0][0] : null,
			to: values.length ? values[values.length - 1][0] : null
		};
	}

	/**
	 * Builds pie slices from any list of items.
	 *
	 * @param {Array<object>} items - Source items.
	 * @param {object} [mapping] - Field names or functions for id, label, value and color. Defaults look for
	 *   label/legend/name/displayName and value/count/total.
	 * @returns {Array<{id: string, name: string, value: number, color: string|null}>} Slices with finite values.
	 */
	function toSlices(items, mapping) {
		var m = mapping || {};
		var out = [];
		(Array.isArray(items) ? items : []).forEach(function (item, i) {
			var value = toNumber(pick(item, m.value, ['value', 'count', 'total']));
			if (value === null) return;
			var name = pick(item, m.label, ['label', 'legend', 'name', 'displayName']);
			var id = pick(item, m.id, ['id']);
			out.push({
				id: String(id !== undefined ? id : (name !== undefined ? name : 'item' + i)),
				name: String(name !== undefined ? name : 'Item ' + (i + 1)),
				value: value,
				color: normalizeColor(pick(item, m.color, ['color']))
			});
		});
		return out;
	}

	/**
	 * Builds bar categories from normalized series (one bar per series, using a statistic) or passes a category list through.
	 *
	 * @param {object|Array} source - Normalized series (from fromGraphData/fromInstanceData) or categories.
	 * @param {string} [stat='avg'] - avg, max, min or last.
	 * @param {object} [opts] - limit (top N) and order ('desc' default, 'asc' or 'none').
	 * @returns {Array<{id: string, name: string, value: number, color: string|null}>} Categories.
	 */
	function toCategories(source, stat, opts) {
		var o = opts || {};
		var key = stat || 'avg';
		var list;
		if (Array.isArray(source)) {
			list = toSlices(source);
		} else {
			list = ((source && source.series) || []).map(function (s) {
				return { id: s.id, name: s.name, value: toNumber(s[key]), color: normalizeColor(s.color) };
			}).filter(function (c) { return c.value !== null; });
		}
		var order = o.order || 'desc';
		if (order !== 'none') list.sort(function (a, b) { return order === 'asc' ? a.value - b.value : b.value - a.value; });
		return o.limit ? list.slice(0, o.limit) : list;
	}

	function tableToCategories(data, opts) {
		var o = opts || {};
		var headers = (firstArray(data, ['columnHeaders', 'columns']) || []).map(function (h) { return typeof h === 'string' ? h : (h && (h.name || h.title || h.label)) || ''; });
		var column = typeof o.column === 'string' ? headers.indexOf(o.column) : (o.column || 0);
		if (column < 0) column = 0;
		var categories = [];
		(firstArray(data, ['rows', 'items']) || []).forEach(function (row, i) {
			var cells = (row && (row.cells || row.values || row.data)) || [];
			var cell = cells[column];
			var value = toNumber(cell && typeof cell === 'object' ? cell.value : cell);
			if (value === null) return;
			var name = row.instanceName || row.instanceDisplayName || row.deviceDisplayName || row.displayName || row.name || row.label || 'Row ' + (i + 1);
			categories.push({ id: String(row.id !== undefined ? row.id : name), name: String(name), value: value, color: normalizeColor(cell && cell.color) });
		});
		return { kind: 'categories', title: data.title || '', column: headers[column] || '', categories: categories };
	}

	/**
	 * Normalizes lm.getWidgetData output by widget type: graph widgets become series, pie widgets become slices,
	 * and big number and table widgets become categories. The result's "kind" says which.
	 *
	 * @param {object} data - Widget data response.
	 * @param {object} [opts] - column (index or header name) for table widgets; passed to the underlying adapter.
	 * @returns {object} { kind: 'series' | 'slices' | 'categories', ... }.
	 */
	function fromWidgetData(data, opts) {
		var d = data || {};
		var type = String(d.type || '').toLowerCase();
		if (Array.isArray(d.lines) && Array.isArray(d.timestamps)) return fromGraphData(d, opts);
		if (type === 'piechart' || type === 'pie') {
			return { kind: 'slices', title: d.title || '', slices: toSlices(firstArray(d, ['pieChartData', 'pieChartItems', 'data', 'items', 'slices']), opts) };
		}
		if (type === 'bignumber') {
			var numbers = firstArray(d, ['numberData', 'bigNumberData', 'bigNumberItems', 'data', 'items']) || [];
			return { kind: 'categories', title: d.title || '', categories: toSlices(numbers, opts) };
		}
		if (type === 'table' || type === 'dynamictable') return tableToCategories(d, opts);
		throw new LMChartsError('Unsupported widget data type: ' + (d.type || '(none)') + '. Supported: graph widgets with lines and timestamps, pieChart, bigNumber and table.');
	}

	// Used only when lm.LMError isn't available (adapters run without an SDK instance)...
	function LMChartsError(message) {
		var ErrorType = root && root.lm && root.lm.LMError;
		if (ErrorType) return new ErrorType(message);
		var e = new Error(message);
		e.name = 'LMError';
		return e;
	}

	// Gauge colors: the Highcharts speedometer demo's green, yellow and red bands, the track behind them, and the needle...
	var GAUGE_BAND_COLORS = ['#55BF3B', '#DDDF0D', '#DF5353'];
	var GAUGE_TRACK_COLOR = '#E0E0E0';
	var GAUGE_NEEDLE_COLOR = '#606060';

	/**
	 * Normalizes gauge input for the gauge builders. The scale comes from the gauge object, then opts, then 0 to 100.
	 * Without bands, the scale gets green, yellow and red bands from 0-60%, 60-80% and 80-100%; bands: false draws none.
	 *
	 * @param {number|object} gauge - A value, or { value, name, min, max }.
	 * @param {object} o - Builder options (min, max, name, bands).
	 * @returns {{value: number|null, needle: number, name: string, min: number, max: number, bands: Array<object>}}
	 *   The value (null for no data), the needle position (the value kept on the scale), and bands sorted by start.
	 */
	function normalizeGauge(gauge, o) {
		var g = isPlainObject(gauge) ? gauge : { value: gauge };
		var min = toNumber(g.min);
		if (min === null) min = toNumber(o.min) !== null ? toNumber(o.min) : 0;
		var max = toNumber(g.max);
		if (max === null) max = toNumber(o.max) !== null ? toNumber(o.max) : 100;
		if (max <= min) max = min + 1;
		var clamp = function (v) { return Math.min(max, Math.max(min, v)); };
		var value = toNumber(g.value);
		var bands = o.bands === false ? [] : (Array.isArray(o.bands) ? o.bands : [0, 0.6, 0.8].map(function (start, i, starts) {
			return { from: min + (max - min) * start, to: min + (max - min) * (starts[i + 1] || 1), color: GAUGE_BAND_COLORS[i] };
		}));
		return {
			value: value,
			needle: value === null ? min : clamp(value),
			name: String(g.name || g.label || o.name || ''),
			min: min,
			max: max,
			bands: bands.map(function (b, i) {
				var from = toNumber(b.from);
				var to = toNumber(b.to);
				return {
					from: clamp(from === null ? min : from),
					to: clamp(to === null ? max : to),
					color: normalizeColor(b.color) || GAUGE_BAND_COLORS[i % GAUGE_BAND_COLORS.length]
				};
			}).filter(function (b) { return b.to > b.from; }).sort(function (a, b) { return a.from - b.from; })
		};
	}

	// Width a gauge's labels may use before long names are cut off with an ellipsis: the chart's width (opts.width, or
	// opts.containerWidth(), which the renderers set) less a margin. 0 when unknown, which leaves names whole...
	function gaugeLabelWidth(o) {
		var width = toNumber(o.width);
		if (width === null && typeof o.containerWidth === 'function') width = toNumber(o.containerWidth());
		return width && width > 40 ? Math.floor(width - 16) : 0;
	}

	// ------------------------------------------------------------
	// ECharts option builders (pure)...

	// Sets the option's palette (ECharts' "color"), which series added through the echarts override use...
	function withEChartsPalette(option, o) {
		if (o && o.colors && o.colors.length) option.color = o.colors.slice();
		return option;
	}

	function valueFormatter(unit) {
		return function (value) { return formatValue(value, unit); };
	}

	// Value axis with SI labels ("50M"), matching Highcharts' axis labels...
	function valueAxisOption() {
		return { type: 'value', axisLabel: { formatter: function (value) { return formatValue(value); } } };
	}

	function colorAt(color, i, palette) {
		var colors = palette && palette.length ? palette : DEFAULT_COLORS;
		return normalizeColor(color) || colors[i % colors.length];
	}

	/**
	 * Reads the wheelZoom option for ECharts: 'alt' (default; Option on a Mac), 'ctrl', 'shift', true (zoom on every
	 * wheel turn) or false (never).
	 *
	 * @param {object} o - Options.
	 * @returns {string|boolean} ECharts zoomOnMouseWheel value.
	 */
	function wheelZoomSetting(o) {
		var v = o.wheelZoom;
		return v === true || v === false || v === 'ctrl' || v === 'shift' ? v : 'alt';
	}

	/**
	 * Keeps wheel events away from an ECharts chart unless the wheelZoom key is held. ECharts cancels every wheel
	 * event over a zoomable area (even when its own zoomOnMouseWheel setting ignores it), which stops the page from
	 * scrolling; stopping the event in the capture phase, before it reaches ECharts, leaves the scroll to the browser.
	 *
	 * @param {Element} el - Chart container.
	 * @param {string|boolean} key - wheelZoomSetting value.
	 * @returns {Function} Removes the guard.
	 */
	function guardWheel(el, key) {
		if (key === true || !el || typeof el.addEventListener !== 'function') return function () {};
		var onWheel = function (e) {
			if (key === false || !e[key + 'Key']) e.stopPropagation();
		};
		el.addEventListener('wheel', onWheel, true);
		el.addEventListener('mousewheel', onWheel, true);
		return function () {
			el.removeEventListener('wheel', onWheel, true);
			el.removeEventListener('mousewheel', onWheel, true);
		};
	}

	/**
	 * Builds an ECharts time series option from normalized series.
	 *
	 * @param {object} normalized - Output of fromGraphData or fromInstanceData.
	 * @param {object} [opts] - type ('line' default or 'bar'), area (fill every series), title (value axis name),
	 *   unit (for tooltip values; defaults to the series unit), zoom (false hides the zoom slider and wheel zoom),
	 *   wheelZoom (see wheelZoomSetting), colors (palette for series without a color).
	 * @returns {object} ECharts option.
	 */
	function timeChartOption(normalized, opts) {
		var o = opts || {};
		var n = normalized || {};
		var values = n.values || [];
		var list = n.series || [];
		var zoom = o.zoom !== false;
		var unit = o.unit !== undefined ? o.unit : n.unit;
		var xAxis = { type: 'time' };
		if (n.from) xAxis.min = n.from;
		if (n.to) xAxis.max = n.to;
		var yAxis = valueAxisOption();
		if (o.title || n.unit) yAxis.name = o.title || n.unit;
		return withEChartsPalette({
			tooltip: { trigger: 'axis', valueFormatter: valueFormatter(unit) },
			legend: { show: list.length > 0, type: 'scroll', top: 0 },
			grid: { top: 40, right: 24, bottom: zoom ? 64 : 32, left: 56 },
			xAxis: xAxis,
			yAxis: yAxis,
			dataZoom: zoom ? [
				{ type: 'inside', zoomOnMouseWheel: wheelZoomSetting(o), moveOnMouseWheel: false },
				{ type: 'slider', height: 18, bottom: 8 }
			] : [],
			series: list.map(function (s, i) {
				var color = colorAt(s.color, i, o.colors);
				var series = {
					id: 'series' + i,
					name: s.name,
					type: o.type === 'bar' ? 'bar' : 'line',
					data: values.map(function (row) { return [row[0], row[i + 1]]; }),
					itemStyle: { color: color }
				};
				if (series.type === 'line') {
					series.showSymbol = false;
					series.connectNulls = false;
					series.sampling = 'lttb';
					series.lineStyle = { color: color, width: 2 };
					if (o.area || s.type === 'area' || s.type === 'stack') series.areaStyle = { opacity: 0.35 };
				}
				if (s.type === 'stack') series.stack = 'stack';
				return series;
			})
		}, o);
	}

	/**
	 * Builds an ECharts pie option from slices.
	 *
	 * @param {Array<object>|object} slices - Output of toSlices, or fromWidgetData's { slices }.
	 * @param {object} [opts] - donut (true for a ring), unit (for tooltip values), colors (palette for slices without
	 *   a color).
	 * @returns {object} ECharts option.
	 */
	function pieChartOption(slices, opts) {
		var o = opts || {};
		var list = Array.isArray(slices) ? slices : (slices && slices.slices) || [];
		return withEChartsPalette({
			tooltip: { trigger: 'item', valueFormatter: valueFormatter(o.unit) },
			legend: { type: 'scroll', bottom: 0 },
			series: [{
				type: 'pie',
				radius: o.donut ? ['45%', '70%'] : '70%',
				center: ['50%', '45%'],
				data: list.map(function (s, i) {
					return { id: String(s.id), name: s.name, value: s.value, itemStyle: { color: colorAt(s.color, i, o.colors) } };
				})
			}]
		}, o);
	}

	/**
	 * Builds an ECharts bar option from categories. Each bar uses its category's color when it has one.
	 *
	 * @param {Array<object>|object} categories - Output of toCategories, or fromWidgetData's { categories }.
	 * @param {object} [opts] - name (series name, default "Value"), color (one color for every bar), horizontal,
	 *   unit (for tooltip values), colors (palette; bars without a color use its first color).
	 * @returns {object} ECharts option.
	 */
	function barChartOption(categories, opts) {
		var o = opts || {};
		var list = Array.isArray(categories) ? categories : (categories && categories.categories) || [];
		var categoryAxis = { type: 'category', data: list.map(function (c) { return c.name; }) };
		var valueAxis = valueAxisOption();
		return withEChartsPalette({
			tooltip: { trigger: 'axis', valueFormatter: valueFormatter(o.unit) },
			grid: { top: 24, right: 24, bottom: 32, left: o.horizontal ? 96 : 56 },
			xAxis: o.horizontal ? valueAxis : categoryAxis,
			yAxis: o.horizontal ? categoryAxis : valueAxis,
			series: [{
				id: 'series0',
				type: 'bar',
				name: o.name || 'Value',
				data: list.map(function (c) {
					return { value: c.value, itemStyle: { color: colorAt(o.color || c.color, 0, o.colors) } };
				})
			}]
		}, o);
	}

	/**
	 * Builds an ECharts graph (network diagram) option from nodes and links. Node colors come from node.color, then
	 * node.status (any value lm.getStatusColor accepts), then a default.
	 *
	 * @param {{nodes: Array<object>, links: Array<object>}} network - nodes ({ id, label|name, color, status, radius })
	 *   and links ({ id, from, to, label, color }).
	 * @param {object} [opts] - layout ('force' default or 'circular'), statusColor function (status, fallback), defaultColor,
	 *   wheelZoom (false turns zooming off; other values zoom, and networkChart limits the wheel to the modifier key).
	 * @returns {object} ECharts option.
	 */
	function networkChartOption(network, opts) {
		var o = opts || {};
		var net = network || {};
		var fallback = o.defaultColor || '#9E9E9E';
		var statusColor = o.statusColor || function () { return null; };
		var layout = o.layout || 'force';
		var series = {
			type: 'graph',
			layout: layout,
			roam: wheelZoomSetting(o) === false ? 'move' : true,
			draggable: true,
			label: { show: true, position: 'right' },
			data: (net.nodes || []).map(function (node) {
				return {
					id: String(node.id),
					name: String(node.label !== undefined ? node.label : (node.name !== undefined ? node.name : node.id)),
					symbolSize: node.radius ? node.radius * 2 : 24,
					itemStyle: { color: normalizeColor(node.color || statusColor(node.status, null) || fallback) }
				};
			}),
			links: (net.links || []).map(function (link) {
				var out = { source: String(link.from), target: String(link.to) };
				if (link.id !== undefined) out.id = String(link.id);
				if (link.label !== undefined) out.label = { show: true, formatter: String(link.label) };
				if (link.color) out.lineStyle = { color: normalizeColor(link.color) };
				return out;
			}),
			lineStyle: { width: 2, opacity: 0.8 }
		};
		if (layout === 'force') series.force = { repulsion: 200, edgeLength: 90 };
		return withEChartsPalette({ tooltip: {}, series: [series] }, o);
	}

	/**
	 * Builds an ECharts speedometer gauge option: a half circle with colored bands, a needle and the value below it.
	 * The needle stops at the ends of the scale, while the label shows the actual value.
	 *
	 * @param {number|object} gauge - A value, or { value, name, min, max }.
	 * @param {object} [opts] - min (default 0), max (default 100), name, unit (for the value and scale labels), bands
	 *   ([{ from, to, color }]; default green, yellow and red at 60% and 80%; false for none), width (chart width in
	 *   pixels; longer names are cut off with an ellipsis, and gaugeChart passes the container's width).
	 * @returns {object} ECharts option.
	 */
	function gaugeChartOption(gauge, opts) {
		var o = opts || {};
		var g = normalizeGauge(gauge, o);
		var span = g.max - g.min;
		var width = gaugeLabelWidth(o);
		// ECharts colors the scale with stops ([end fraction, color]); gaps between bands show the track...
		var stops = [];
		var pos = g.min;
		g.bands.forEach(function (b) {
			if (b.to <= pos) return;
			if (b.from > pos) stops.push([(b.from - g.min) / span, GAUGE_TRACK_COLOR]);
			stops.push([(b.to - g.min) / span, b.color]);
			pos = b.to;
		});
		if (pos < g.max) stops.push([1, GAUGE_TRACK_COLOR]);
		return {
			tooltip: { formatter: function () { return (g.name ? g.name + ': ' : '') + formatValue(g.value, o.unit); } },
			series: [{
				id: 'series0',
				type: 'gauge',
				min: g.min,
				max: g.max,
				startAngle: 180,
				endAngle: 0,
				center: ['50%', '75%'],
				radius: '100%',
				splitNumber: 5,
				axisLine: { lineStyle: { width: 18, color: stops } },
				axisTick: { distance: -18, length: 6, lineStyle: { color: '#fff', width: 1 } },
				splitLine: { distance: -18, length: 18, lineStyle: { color: '#fff', width: 2 } },
				axisLabel: { distance: 24, fontSize: 11, formatter: function (v) { return formatValue(v, '', 1); } },
				pointer: { length: '60%', width: 6, itemStyle: { color: GAUGE_NEEDLE_COLOR } },
				anchor: { show: true, size: 12, itemStyle: { color: GAUGE_NEEDLE_COLOR } },
				title: width ? { offsetCenter: [0, '42%'], fontSize: 12, width: width, overflow: 'truncate' } : { offsetCenter: [0, '42%'], fontSize: 12 },
				detail: { offsetCenter: [0, '22%'], fontSize: 18, fontWeight: 'bold', formatter: function () { return formatValue(g.value, o.unit); } },
				data: [{ value: g.needle, name: g.name }]
			}]
		};
	}

	// ------------------------------------------------------------
	// Highcharts config builders (pure)...

	// The exporting menu is off: on LogicMonitor dashboards its items show without text, and the widget toolbar
	// already offers full screen...
	function highchartsBase(o) {
		var base = { title: { text: null }, credits: { enabled: false }, exporting: { enabled: false } };
		if (o && o.colors && o.colors.length) base.colors = o.colors.slice();
		return base;
	}

	// Tooltip line for one point, with the value formatted like formatValue (and the share of the total for pies)...
	function highchartsPointFormatter(unit, withPercent) {
		return function () {
			var percent = withPercent && typeof this.percentage === 'number' ? ' (' + this.percentage.toFixed(1) + '%)' : '';
			return '<span style="color:' + this.color + '">\u25CF</span> ' + this.series.name + ': <b>' + formatValue(this.y, unit) + '</b>' + percent + '<br/>';
		};
	}

	/**
	 * Builds a Highcharts time series config from normalized series. Times show in the browser's time zone.
	 *
	 * @param {object} normalized - Output of fromGraphData or fromInstanceData.
	 * @param {object} [opts] - type ('line' default or 'bar' for columns), area (fill every series), title (value axis
	 *   title), unit (for tooltip values; defaults to the series unit), zoom (false turns off drag-to-zoom), colors
	 *   (palette for series without a color).
	 * @returns {object} Highcharts config.
	 */
	function timeChartConfig(normalized, opts) {
		var o = opts || {};
		var n = normalized || {};
		var values = n.values || [];
		var list = n.series || [];
		var xAxis = { type: 'datetime' };
		if (n.from) xAxis.min = n.from;
		if (n.to) xAxis.max = n.to;
		return deepMerge(highchartsBase(o), {
			chart: o.zoom === false ? {} : { zoomType: 'x', zooming: { type: 'x' } },
			time: { useUTC: false },
			legend: { enabled: list.length > 0 },
			tooltip: { shared: true, pointFormatter: highchartsPointFormatter(o.unit !== undefined ? o.unit : n.unit) },
			xAxis: xAxis,
			yAxis: { title: { text: o.title || n.unit || null } },
			plotOptions: { series: { connectNulls: false, marker: { enabled: false } }, area: { fillOpacity: 0.35 } },
			series: list.map(function (s, i) {
				var series = {
					id: 'series' + i,
					name: s.name,
					color: colorAt(s.color, i, o.colors),
					type: o.type === 'bar' ? 'column' : (o.area || s.type === 'area' || s.type === 'stack' ? 'area' : 'line'),
					data: values.map(function (row) { return [row[0], row[i + 1]]; })
				};
				if (s.type === 'stack') series.stacking = 'normal';
				return series;
			})
		});
	}

	/**
	 * Builds a Highcharts pie config from slices.
	 *
	 * @param {Array<object>|object} slices - Output of toSlices, or fromWidgetData's { slices }.
	 * @param {object} [opts] - donut (true for a ring), name (series name shown in the tooltip, default "Value"),
	 *   unit (for tooltip values), colors (palette for slices without a color).
	 * @returns {object} Highcharts config.
	 */
	function pieChartConfig(slices, opts) {
		var o = opts || {};
		var list = Array.isArray(slices) ? slices : (slices && slices.slices) || [];
		var series = {
			id: 'series0',
			type: 'pie',
			name: o.name || 'Value',
			data: list.map(function (s, i) {
				return { id: String(s.id), name: s.name, y: s.value, color: colorAt(s.color, i, o.colors) };
			})
		};
		if (o.donut) series.innerSize = '50%';
		return deepMerge(highchartsBase(o), {
			tooltip: { pointFormatter: highchartsPointFormatter(o.unit, true) },
			plotOptions: { pie: { showInLegend: true } },
			series: [series]
		});
	}

	/**
	 * Builds a Highcharts column (or horizontal bar) config from categories. Each bar uses its category's color.
	 *
	 * @param {Array<object>|object} categories - Output of toCategories, or fromWidgetData's { categories }.
	 * @param {object} [opts] - name (series name, default "Value"), color (one color for every bar), horizontal,
	 *   unit (for tooltip values), colors (palette; bars without a color use its first color).
	 * @returns {object} Highcharts config.
	 */
	function barChartConfig(categories, opts) {
		var o = opts || {};
		var list = Array.isArray(categories) ? categories : (categories && categories.categories) || [];
		return deepMerge(highchartsBase(o), {
			legend: { enabled: false },
			tooltip: { pointFormatter: highchartsPointFormatter(o.unit) },
			xAxis: { categories: list.map(function (c) { return c.name; }), title: { text: null } },
			yAxis: { title: { text: null } },
			series: [{
				id: 'series0',
				type: o.horizontal ? 'bar' : 'column',
				name: o.name || 'Value',
				data: list.map(function (c) {
					return { y: c.value, color: colorAt(o.color || c.color, 0, o.colors) };
				})
			}]
		});
	}

	/**
	 * Builds a Highcharts networkgraph config from nodes and links. Needs the Highcharts networkgraph module. Node colors
	 * come from node.color, then node.status (any value lm.getStatusColor accepts), then a default.
	 *
	 * @param {{nodes: Array<object>, links: Array<object>}} network - nodes ({ id, label|name, color, status, radius })
	 *   and links ({ id, from, to, label, color }).
	 * @param {object} [opts] - statusColor function (status, fallback), defaultColor, name (series name).
	 * @returns {object} Highcharts config.
	 */
	function networkChartConfig(network, opts) {
		var o = opts || {};
		var net = network || {};
		var fallback = o.defaultColor || '#9E9E9E';
		var statusColor = o.statusColor || function () { return null; };
		return deepMerge(highchartsBase(o), {
			series: [{
				id: 'series0',
				type: 'networkgraph',
				name: o.name || 'Network',
				draggable: true,
				dataLabels: { enabled: true, linkFormat: '{point.options.label}' },
				nodes: (net.nodes || []).map(function (node) {
					return {
						id: String(node.id),
						name: String(node.label !== undefined ? node.label : (node.name !== undefined ? node.name : node.id)),
						color: normalizeColor(node.color || statusColor(node.status, null) || fallback),
						marker: { radius: node.radius || 12 }
					};
				}),
				data: (net.links || []).map(function (link) {
					var out = { from: String(link.from), to: String(link.to) };
					if (link.id !== undefined) out.id = String(link.id);
					if (link.label !== undefined) out.label = String(link.label);
					if (link.color) out.color = normalizeColor(link.color);
					return out;
				})
			}]
		});
	}

	/**
	 * Builds a Highcharts speedometer gauge config: a half circle with colored bands, a needle and the value below it.
	 * Needs the Highcharts "gauge" series type (highcharts-more). The needle stops at the ends of the scale, while the
	 * label shows the actual value.
	 *
	 * @param {number|object} gauge - A value, or { value, name, min, max }.
	 * @param {object} [opts] - min (default 0), max (default 100), name, unit (for the value and scale labels), bands
	 *   ([{ from, to, color }]; default green, yellow and red at 60% and 80%; false for none), width (chart width in
	 *   pixels; longer names are cut off with an ellipsis, and gaugeChart passes the container's width).
	 * @returns {object} Highcharts config.
	 */
	function gaugeChartConfig(gauge, opts) {
		var o = opts || {};
		var g = normalizeGauge(gauge, o);
		var text = formatValue(g.value, o.unit);
		var width = gaugeLabelWidth(o);
		var labelStyle = width ? { width: width + 'px', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : {};
		var bandThickness = 20;
		var plotBands = [{ from: g.min, to: g.max, color: GAUGE_TRACK_COLOR, thickness: bandThickness, borderRadius: 4 }].concat(g.bands.map(function (b) {
			return { from: b.from, to: b.to, color: b.color, thickness: bandThickness, borderRadius: 4 };
		}));
		return deepMerge(highchartsBase(o), {
			chart: { type: 'gauge', plotBackgroundColor: null, plotBorderWidth: 0, plotShadow: false },
			// Leave room around the arc for scale labels, including the two endpoints.
			pane: { startAngle: -90, endAngle: 90, background: null, center: ['50%', '73%'], size: '84%' },
			tooltip: { formatter: function () { return (g.name ? g.name + ': ' : '') + '<b>' + text + '</b>'; } },
			yAxis: {
				min: g.min,
				max: g.max,
				// The bands use these exact bounds, so tick rounding would leave part of the arc uncovered.
				startOnTick: false,
				endOnTick: false,
				tickPixelInterval: 50,
				tickPosition: 'inside',
				tickColor: '#FFFFFF',
				tickLength: bandThickness,
				tickWidth: 2,
				minorTicks: true,
				minorTickInterval: 'auto',
				minorTickPosition: 'inside',
				minorTickColor: '#FFFFFF',
				minorTickLength: 6,
				minorTickWidth: 1,
				lineWidth: 0,
				labels: { distance: 9, style: { fontSize: '11px' }, formatter: function () { return formatValue(this.value, '', 1); } },
				plotBands: plotBands
			},
			series: [{
				id: 'series0',
				type: 'gauge',
				name: g.name || 'Value',
				data: [g.needle],
				wrap: false,
				dataLabels: {
					// Without allowOverlap, Highcharts 13 hides (opacity 0) a label as wide as the chart, such as a long
					// LogicMonitor datapoint description...
					allowOverlap: true,
					borderWidth: 0,
					y: 12,
					style: labelStyle,
					formatter: function () {
						var name = g.name ? '<br/><span style="font-size:12px;font-weight:normal">' + g.name + '</span>' : '';
						return '<span style="font-size:18px">' + text + '</span>' + name;
					}
				},
				dial: { radius: '65%', backgroundColor: GAUGE_NEEDLE_COLOR, baseWidth: 8, topWidth: 2, baseLength: '45%', rearLength: '0%' },
				pivot: { backgroundColor: GAUGE_NEEDLE_COLOR, radius: 6 }
			}]
		});
	}

	// LogicMonitor's dashboard page exposes its build as window._Highcharts; the other names are accepted as well...
	var HIGHCHARTS_GLOBALS = ['_Highcharts', '_HighCharts', 'Highcharts'];

	/**
	 * Finds the portal's Highcharts: the parent (dashboard) window first, then the widget's own window, checking
	 * _Highcharts, _HighCharts and Highcharts in each.
	 *
	 * @param {object} w - Widget window.
	 * @returns {object|null} Highcharts namespace with chart(), or null.
	 */
	function findHighcharts(w) {
		var windows = [];
		try {
			if (w && w.parent && w.parent !== w) windows.push(w.parent);
		} catch (e) {
			/* cross-origin parent... */
		}
		if (w) windows.push(w);
		for (var i = 0; i < windows.length; i++) {
			for (var j = 0; j < HIGHCHARTS_GLOBALS.length; j++) {
				var H;
				try {
					H = windows[i][HIGHCHARTS_GLOBALS[j]];
				} catch (e) {
					H = null;
				}
				if (H && typeof H.chart === 'function') return H;
			}
		}
		return null;
	}

	/**
	 * Lists series types a Highcharts config uses that this Highcharts build doesn't have (for example "area" in a
	 * Highmaps build without it). Returns an empty list when the build doesn't expose its series registry.
	 *
	 * @param {object} H - Highcharts namespace.
	 * @param {object} config - Highcharts config.
	 * @returns {Array<string>} Missing series types.
	 */
	function missingSeriesTypes(H, config) {
		var types = H.seriesTypes || (H.SeriesRegistry && H.SeriesRegistry.seriesTypes);
		if (!types) return [];
		var fallbackType = (config.chart && config.chart.type) || 'line';
		return (config.series || []).map(function (s) { return s.type || fallbackType; }).filter(function (t, i, all) {
			return all.indexOf(t) === i && !types[t];
		});
	}

	// Converts an opaque computed "rgb(r, g, b)" color to hex; other colors are returned as they are...
	function rgbToHex(color) {
		var m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(color);
		if (!m || (m[4] !== undefined && m[4] !== '1' && m[4] !== '100%')) return color;
		return '#' + [m[1], m[2], m[3]].map(function (n) { return ('0' + Number(n).toString(16)).slice(-2); }).join('').toUpperCase();
	}

	/**
	 * Resolves Highcharts palette colors to concrete colors as a document defines them, using a hidden probe element
	 * with the highcharts-container class. The browser resolves var(--highcharts-color-N), var() fallbacks,
	 * light-dark() and so on; a color that uses an undefined variable comes back null. Returns nulls when the document
	 * can't be read.
	 *
	 * @param {object} view - Window for doc.
	 * @param {object} doc - Document.
	 * @param {Array} colors - Palette colors from Highcharts' options.
	 * @param {Function} [prepare] - Called with the probe before reading; returns a cleanup function.
	 * @returns {Array<string|null>} Resolved colors.
	 */
	function readHighchartsColors(view, doc, colors, prepare) {
		var result = colors.map(function () { return null; });
		try {
			var probe = doc.createElement('div');
			probe.className = 'highcharts-container';
			probe.setAttribute('aria-hidden', 'true');
			probe.style.cssText = 'position:absolute;left:-10000px;top:0;width:10px;height:10px;overflow:hidden;visibility:hidden';
			(doc.body || doc.documentElement).appendChild(probe);
			var cleanup = null;
			try {
				if (prepare) cleanup = prepare(probe);
				var style = view.getComputedStyle(probe);
				result = colors.map(function (color) {
					var c = typeof color === 'string' ? normalizeColor(color) : null;
					if (!c) return null;
					var ref = /^\s*var\(\s*(--[\w-]+)\s*(,)?/.exec(c);
					if (ref && !ref[2] && !String(style.getPropertyValue(ref[1]) || '').trim()) return null;
					probe.style.color = '';
					probe.style.color = c;
					if (!probe.style.color) return null;
					return rgbToHex(String(view.getComputedStyle(probe).color || '').trim()) || null;
				});
			} finally {
				if (cleanup) cleanup();
				probe.parentNode.removeChild(probe);
			}
		} catch (e) {
			/* document not readable... */
		}
		return result;
	}

	// ------------------------------------------------------------
	// Per-instance helpers (loader and renderers)...

	/**
	 * Creates the lm.charts object for one SDK instance.
	 *
	 * @param {object} lm - SDK instance.
	 * @returns {object} The charts helpers.
	 */
	function createCharts(lm) {
		var cfg = { window: null, src: '', engine: 'auto', colors: null };
		var loadPromise = null;
		var fallbackLogged = {};
		var paletteCache = null;
		// Live chart handles and their containers, destroyed when the widget's page goes away (see watchPageHide)...
		var handles = new Map();
		var pageHideWindow = null;

		var charts = {
			version: VERSION,
			PINNED_ECHARTS_URL: PINNED_ECHARTS_URL,
			fromGraphData: fromGraphData,
			fromInstanceData: fromInstanceData,
			fromWidgetData: fromWidgetData,
			toCategories: toCategories,
			toSlices: toSlices,
			normalizeColor: normalizeColor,
			formatValue: formatValue,
			timeChartOption: timeChartOption,
			pieChartOption: pieChartOption,
			barChartOption: barChartOption,
			networkChartOption: function (network, opts) {
				return networkChartOption(network, deepMerge({ statusColor: lm.getStatusColor }, opts || {}));
			},
			gaugeChartOption: gaugeChartOption,
			timeChartConfig: timeChartConfig,
			pieChartConfig: pieChartConfig,
			barChartConfig: barChartConfig,
			networkChartConfig: function (network, opts) {
				return networkChartConfig(network, deepMerge({ statusColor: lm.getStatusColor }, opts || {}));
			},
			gaugeChartConfig: gaugeChartConfig
		};

		var builders = {
			time: { highcharts: timeChartConfig, echarts: timeChartOption },
			pie: { highcharts: pieChartConfig, echarts: pieChartOption },
			bar: { highcharts: barChartConfig, echarts: barChartOption },
			network: { highcharts: charts.networkChartConfig, echarts: charts.networkChartOption },
			gauge: { highcharts: gaugeChartConfig, echarts: gaugeChartOption }
		};

		function win() {
			return cfg.window || root;
		}

		function fail(message, cause) {
			return new lm.LMError(message, { cause: cause });
		}

		function loaded(w) {
			return !!(w.echarts && typeof w.echarts.init === 'function');
		}

		function checkEngine(engine) {
			if (['auto', 'highcharts', 'echarts'].indexOf(engine) === -1) throw fail('Unknown chart engine: ' + engine + '. Use auto, highcharts or echarts.');
			return engine;
		}

		/**
		 * Updates the charts settings and returns lm.charts.
		 *
		 * @param {object} options - engine ('auto' default, 'highcharts' or 'echarts'), src (ECharts URL to try first),
		 *   colors (default palette for every chart; null goes back to the portal's palette) and window (replacement
		 *   window, mainly for tests).
		 * @returns {object} lm.charts.
		 */
		charts.configure = function (options) {
			var o = options || {};
			if (o.window !== undefined) cfg.window = o.window;
			if (o.src !== undefined) cfg.src = o.src || '';
			if (o.engine !== undefined) cfg.engine = checkEngine(o.engine || 'auto');
			if (o.colors !== undefined) {
				var colors = Array.isArray(o.colors) ? o.colors.map(normalizeColor).filter(Boolean) : [];
				cfg.colors = colors.length ? colors : null;
			}
			return charts;
		};

		/**
		 * Returns the portal's Highcharts (window.parent._Highcharts on a dashboard), or null.
		 *
		 * @returns {object|null} Highcharts namespace.
		 */
		charts.highcharts = function () {
			return findHighcharts(win());
		};

		// Returns the portal's Highcharts palette as concrete colors. Highcharts 13 keeps its palette in CSS variables
		// that each chart's renderer injects, so a hidden renderer is drawn in the widget's document while the colors
		// are read. Cached per Highcharts namespace once read (an empty result is retried on the next call).
		function portalPalette(H) {
			if (paletteCache && paletteCache.H === H) return paletteCache.colors;
			var w = win();
			var options = null;
			try {
				options = typeof H.getOptions === 'function' ? H.getOptions() : null;
			} catch (e) {
				options = null;
			}
			var raw = options && Array.isArray(options.colors) ? options.colors : [];
			var colors = [];
			if (raw.length && w.document) {
				colors = readHighchartsColors(w, w.document, raw, typeof H.Renderer === 'function' ? function (probe) {
					var renderer = new H.Renderer(probe, 10, 10);
					return function () { renderer.destroy(); };
				} : null).filter(Boolean);
			}
			if (colors.length) paletteCache = { H: H, colors: colors };
			return colors;
		}

		/**
		 * Returns the default palette charts use for series, slices and bars without their own color: the colors set
		 * with configure({ colors }), else the portal's Highcharts palette, else the SDK's built-in palette.
		 *
		 * @returns {Array<string>} Colors.
		 */
		charts.palette = function () {
			if (cfg.colors) return cfg.colors.slice();
			var H = charts.highcharts();
			var colors = H ? portalPalette(H) : [];
			return (colors.length ? colors : DEFAULT_COLORS).slice();
		};

		function highchartsName(H) {
			return (H.product || 'Highcharts') + ' ' + (H.version || '');
		}

		// Returns why Highcharts can't draw this config, or '' when it can...
		function highchartsProblem(H, config) {
			if (!H) return 'Highcharts is not available (no window.parent._Highcharts; is the widget on a dashboard?)';
			var missing = missingSeriesTypes(H, config);
			return missing.length ? highchartsName(H) + ' has no ' + missing.join(', ') + ' series type' : '';
		}

		function loadScript(w, src) {
			return new Promise(function (resolve, reject) {
				var doc = w.document;
				var script = doc.createElement('script');
				script.src = src;
				script.onload = function () { resolve(); };
				script.onerror = function () { reject(new Error('Failed to load ' + src)); };
				(doc.head || doc.documentElement).appendChild(script);
			});
		}

		/**
		 * Loads ECharts into this widget's window once.
		 *
		 * @param {object} [opts] - src (URL to try first).
		 * @returns {Promise<object>} The echarts namespace.
		 */
		charts.loadECharts = function (opts) {
			var o = opts || {};
			var w = win();
			if (loaded(w)) return Promise.resolve(w.echarts);
			if (loadPromise) return loadPromise;
			var sources = [o.src, cfg.src, PINNED_ECHARTS_URL].filter(function (src, i, all) {
				return src && all.indexOf(src) === i;
			});
			var errors = [];
			loadPromise = sources.reduce(function (chain, src) {
				return chain.then(function (ns) {
					if (ns) return ns;
					return loadScript(w, src).then(function () {
						if (loaded(w)) {
							lm.debug('Loaded ECharts ' + (w.echarts.version || '') + ' from ' + src);
							return w.echarts;
						}
						errors.push(src + ' loaded but did not define echarts');
						return null;
					}, function (e) {
						errors.push(e.message);
						return null;
					});
				});
			}, Promise.resolve(null)).then(function (ns) {
				if (ns) return ns;
				loadPromise = null;
				throw fail('Could not load ECharts (' + errors.join('; ') + '). Check the portal\'s Content Security Policy and network access to cdn.jsdelivr.net.');
			});
			return loadPromise;
		};

		function resolveContainer(container) {
			var el = typeof container === 'string' ? win().document.getElementById(container) : container;
			if (!el) throw fail('Chart container not found: ' + container);
			return el;
		}

		// Removes any chart either engine already drew in the container...
		function clearContainer(el) {
			handles.forEach(function (container, handle) {
				if (container === el) handle.destroy();
			});
			var w = win();
			var existing = w.echarts && w.echarts.getInstanceByDom ? w.echarts.getInstanceByDom(el) : null;
			if (existing) existing.dispose();
			var H = charts.highcharts();
			(H && H.charts ? H.charts : []).forEach(function (chart) {
				if (chart && chart.renderTo === el) {
					try {
						chart.destroy();
					} catch (e) {
						lm.debug('Highcharts destroy() failed: ' + e.message);
					}
				}
			});
			el.textContent = '';
		}

		// Highcharts charts live in the dashboard page's Highcharts (its charts list and window listeners), so charts
		// left when the widget's iframe reloads or is removed would stay referenced there. Destroys every live chart
		// when the widget's page is hidden for good...
		function watchPageHide() {
			var w = win();
			if (pageHideWindow === w || typeof w.addEventListener !== 'function') return;
			pageHideWindow = w;
			w.addEventListener('pagehide', function (event) {
				if (event && event.persisted) return;
				Array.from(handles.keys()).forEach(function (handle) { handle.destroy(); });
			});
		}

		/**
		 * Runs loadData every ms milliseconds and passes its result to handle.update(). The next run is scheduled
		 * only after the current one finishes, runs are skipped while the page is hidden (an overdue run happens as
		 * soon as it's visible again), and results that arrive after stop() or destroy() are ignored.
		 *
		 * @returns {{stop: Function, refreshNow: Function}} Controller.
		 */
		function startRefresh(handle, ms, loadData, opts) {
			var o = opts || {};
			var interval = Math.max(MIN_REFRESH_MS, toNumber(ms) || DEFAULT_REFRESH_MS);
			var w = win();
			var setTimer = typeof w.setTimeout === 'function' ? w.setTimeout.bind(w) : setTimeout;
			var clearTimer = typeof w.clearTimeout === 'function' ? w.clearTimeout.bind(w) : clearTimeout;
			var doc = w.document;
			var listens = !!(doc && typeof doc.addEventListener === 'function');
			var timer = null;
			var running = null;
			var overdue = false;
			var stopped = !handle.chart;
			var controller = {};

			function hidden() {
				return !!(doc && doc.hidden);
			}

			function schedule() {
				if (!stopped) timer = setTimer(tick, interval);
			}

			function tick() {
				timer = null;
				if (hidden()) overdue = true;
				else controller.refreshNow();
			}

			function onVisibilityChange() {
				if (overdue && !hidden()) controller.refreshNow();
			}

			function report(e) {
				try {
					if (o.onError) o.onError(e);
					else lm.error('Chart refresh failed: ' + (e && e.message ? e.message : e));
				} catch (ignored) {
					/* a failing error handler must not stop the timer... */
				}
			}

			controller.refreshNow = function () {
				if (stopped) return Promise.resolve();
				if (running) return running;
				clearTimer(timer);
				timer = null;
				overdue = false;
				running = Promise.resolve().then(function () { return stopped ? undefined : loadData(); }).then(function (data) {
					if (!stopped && handle.chart && data !== undefined) handle.update(data);
				}).catch(function (e) {
					if (!stopped) report(e);
				}).then(function () {
					running = null;
					if (!handle.chart) controller.stop();
					else schedule();
				});
				return running;
			};

			controller.stop = function () {
				if (stopped) return;
				stopped = true;
				clearTimer(timer);
				timer = null;
				if (listens) doc.removeEventListener('visibilitychange', onVisibilityChange);
			};

			if (!stopped) {
				if (listens) doc.addEventListener('visibilitychange', onVisibilityChange);
				schedule();
			}
			return controller;
		}

		function makeHandle(engine, chart, el, o, apply, resize, dispose) {
			var stopObserving = function () {};
			var refresher = null;
			var handle = { engine: engine, chart: chart };
			handle.update = function (input) {
				if (handle.chart) apply(handle.chart, input);
				return handle;
			};
			handle.refreshEvery = function (ms, loadData, opts) {
				if (typeof loadData !== 'function') throw fail('refreshEvery needs a loadData function.');
				if (refresher) refresher.stop();
				refresher = startRefresh(handle, ms, loadData, opts);
				return refresher;
			};
			handle.destroy = function () {
				handles.delete(handle);
				if (refresher) refresher.stop();
				stopObserving();
				if (handle.chart) {
					try {
						dispose(handle.chart);
					} catch (e) {
						lm.debug('Chart dispose failed: ' + e.message);
					}
				}
				handle.chart = null;
			};
			if (o.autoResize !== false) {
				stopObserving = lm.context.observeSize(function () {
					if (handle.chart) resize(handle.chart);
				}, el);
			}
			handles.set(handle, el);
			watchPageHide();
			return handle;
		}

		/**
		 * Draws a chart with Highcharts or ECharts and returns a handle with engine, chart, update(data) and destroy().
		 */
		async function render(kind, container, data, opts) {
			var o = opts || {};
			var el = resolveContainer(container);
			o = Object.assign({}, o, {
				colors: o.colors ? o.colors.map(normalizeColor).filter(Boolean) : charts.palette(),
				// Read when the config is built (on draw and on each update), so it follows the container's size...
				containerWidth: function () { return el.clientWidth || 0; }
			});
			var mode = checkEngine(o.engine || cfg.engine || 'auto');
			if (mode !== 'echarts') {
				var H = charts.highcharts();
				var buildConfig = builders[kind].highcharts;
				// With autoResize the SDK reflows the chart itself, so Highcharts' own reflow (which watches from the
				// dashboard page) is turned off...
				var reflow = o.autoResize !== false ? { chart: { reflow: false } } : {};
				var config = function (input) { return deepMerge(deepMerge(buildConfig(input, o), reflow), o.highcharts || {}); };
				var first = H ? config(data) : null;
				var problem = highchartsProblem(H, first);
				if (!problem) {
					clearContainer(el);
					var hcChart = H.chart(el, first);
					return makeHandle('highcharts', hcChart, el, o,
						function (chart, input) {
							var next = config(input);
							var missing = missingSeriesTypes(H, next);
							if (missing.length) throw fail(highchartsName(H) + ' has no ' + missing.join(', ') + ' series type; draw this chart with engine "echarts".');
							chart.update(next, true, true);
						},
						function (chart) { chart.reflow(); },
						function (chart) { chart.destroy(); });
				}
				if (mode === 'highcharts') throw fail(problem + '.');
				if (!fallbackLogged[problem]) {
					fallbackLogged[problem] = true;
					lm.debug(problem + '; drawing ' + kind + ' charts with ECharts.');
				}
			}
			var buildOption = builders[kind].echarts;
			var option = function (input) { return deepMerge(buildOption(input, o), o.echarts || {}); };
			var echarts = await charts.loadECharts(o.loader);
			clearContainer(el);
			var ecChart = echarts.init(el, o.theme || null, { renderer: o.renderer || 'canvas' });
			var unguardWheel = guardWheel(el, wheelZoomSetting(o));
			ecChart.setOption(option(data));
			return makeHandle('echarts', ecChart, el, o,
				function (chart, input) { chart.setOption(option(input), { notMerge: true }); },
				function (chart) { chart.resize(); },
				function (chart) {
					unguardWheel();
					if (!(chart.isDisposed && chart.isDisposed())) chart.dispose();
				});
		}

		/**
		 * Draws a time series chart from normalized series (fromGraphData / fromInstanceData).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {object} series - Normalized series.
		 * @param {object} [opts] - timeChartConfig/timeChartOption options, engine, highcharts and echarts (overrides),
		 *   colors (palette; defaults to lm.charts.palette()), theme and renderer (ECharts only), autoResize, loader.
		 * @returns {Promise<{engine: string, chart: object, update: Function, destroy: Function}>} Chart handle.
		 */
		charts.timeChart = function (container, series, opts) {
			return render('time', container, series, opts);
		};

		/**
		 * Draws a pie chart from slices (toSlices or fromWidgetData's { slices }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} slices - Slices.
		 * @param {object} [opts] - pieChartConfig/pieChartOption options plus the common renderer options.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.pieChart = function (container, slices, opts) {
			return render('pie', container, slices, opts);
		};

		/**
		 * Draws a bar chart from categories (toCategories or fromWidgetData's { categories }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} categories - Categories.
		 * @param {object} [opts] - barChartConfig/barChartOption options plus the common renderer options.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.barChart = function (container, categories, opts) {
			return render('bar', container, categories, opts);
		};

		/**
		 * Draws a network diagram from { nodes, links }. Nodes are colored by node.color or node.status (lm.getStatusColor).
		 * Uses ECharts under engine "auto" when the portal's Highcharts has no networkgraph module.
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {{nodes: Array, links: Array}} network - Nodes and links.
		 * @param {object} [opts] - networkChartConfig/networkChartOption options plus the common renderer options.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.networkChart = function (container, network, opts) {
			return render('network', container, network, opts);
		};

		/**
		 * Draws a speedometer gauge from a value or { value, name, min, max }. Uses ECharts under engine "auto" when the
		 * portal's Highcharts has no gauge series type (highcharts-more).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {number|object} gauge - A value, or { value, name, min, max }.
		 * @param {object} [opts] - gaugeChartConfig/gaugeChartOption options plus the common renderer options.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.gaugeChart = function (container, gauge, opts) {
			return render('gauge', container, gauge, opts);
		};

		return charts;
	}

	/**
	 * Adds lm.charts to an SDK instance, and wraps its create() so new instances get their own lm.charts too.
	 *
	 * @param {object} lm - SDK instance.
	 * @returns {object} The instance.
	 */
	function install(lm) {
		if (!lm || lm.charts) return lm;
		lm.charts = createCharts(lm);
		var create = lm.create;
		if (typeof create === 'function') {
			lm.create = function () {
				return install(create.apply(this, arguments));
			};
		}
		return lm;
	}

	var api = {
		install: install,
		version: VERSION,
		PINNED_ECHARTS_URL: PINNED_ECHARTS_URL,
		fromGraphData: fromGraphData,
		fromInstanceData: fromInstanceData,
		fromWidgetData: fromWidgetData,
		toCategories: toCategories,
		toSlices: toSlices,
		normalizeColor: normalizeColor,
		formatValue: formatValue,
		timeChartOption: timeChartOption,
		pieChartOption: pieChartOption,
		barChartOption: barChartOption,
		networkChartOption: networkChartOption,
		gaugeChartOption: gaugeChartOption,
		timeChartConfig: timeChartConfig,
		pieChartConfig: pieChartConfig,
		barChartConfig: barChartConfig,
		networkChartConfig: networkChartConfig,
		gaugeChartConfig: gaugeChartConfig,
		highcharts: function () { return findHighcharts(root); }
	};

	if (root && root.lm) install(root.lm);
	else if (root && root.console) root.console.warn('lm-charts.js: load lm-sdk.js first; lm.charts was not installed.');

	if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
