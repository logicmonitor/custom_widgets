/**
 * lm-charts.js - ZoomCharts helpers for the LogicMonitor custom widget SDK (lm-sdk.js).
 *
 * Optional add-on: load it after lm-sdk.js and it adds "lm.charts" to the global lm and to every instance made
 * with lm.create(). Single file, no build step, ES2017, ASCII only (same rules as lm-sdk.js).
 *
 *   var graph = await lm.getGraphData(deviceId, ddsId, instanceId, graphId, { start: start, end: end });
 *   await lm.charts.timeChart("chart", lm.charts.fromGraphData(graph));
 *
 * ZoomCharts is the charting library LogicMonitor dashboards already license. The license is read from the
 * portal's LMGlobalData.ZoomChartInfo at runtime and applied to this widget's window before charts are created.
 */
(function (root) {
	'use strict';

	var VERSION = '1.0.0';

	// A fixed build, never the CDN's "latest": newer builds can be rejected by the portal's license...
	var PINNED_ZOOMCHARTS_URL = 'https://cdn.zoomcharts-cloud.com/1/21/23/zoomcharts.js';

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

	/**
	 * Removes the leftover string concatenation LogicMonitor stores in the ZoomCharts key (for example
	 * 'abc"+ "def') and any whitespace.
	 *
	 * @param {*} raw - Key as stored in LMGlobalData.
	 * @returns {string} Cleaned key.
	 */
	function cleanZoomChartsKey(raw) {
		return String(raw === null || raw === undefined ? '' : raw).replace(/"\s*\+\s*"/g, '').replace(/\s+/g, '');
	}

	/**
	 * Parses a ZoomCharts license name such as "ZCB-abc123: SDK for *.logicmonitor.com; upgrades until: 2026-12-12".
	 * The third character is the license type. For type "B" the library compares the trailing date with today and
	 * shows an "expired" banner after it; for types "F" and "O" it rejects library builds released after the date.
	 *
	 * @param {string} license - License name.
	 * @param {Date} [now] - Current date (for tests).
	 * @returns {{id: string, type: string, date: string|null, domain: string|null, expired: boolean, buildCutoff: string|null}} License details.
	 */
	function parseZoomChartsLicense(license, now) {
		var s = String(license || '');
		var date = (s.match(/(\d{4}-\d{2}-\d{2})\s*$/) || [])[1] || null;
		var type = s.charAt(2) || '';
		var today = (now || new Date()).toISOString().slice(0, 10);
		return {
			id: s.indexOf(':') > 0 ? s.slice(0, s.indexOf(':')) : s,
			type: type,
			date: date,
			domain: (s.match(/\*\.([A-Za-z0-9.-]+)/) || [])[1] || null,
			expired: type === 'B' && !!date && date < today,
			buildCutoff: type === 'F' || type === 'O' ? date : null
		};
	}

	function isPlainObject(value) {
		return !!value && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]' &&
			(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
	}

	/**
	 * Deep-merges plain objects. Arrays, DOM elements and other values from the source replace the target's.
	 *
	 * @param {object} target - Base settings (not modified).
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

	// ------------------------------------------------------------
	// Adapters (pure)...

	/**
	 * Normalizes lm.getGraphData output (or a graph widget's data) into series and ZoomCharts value rows.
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
				color: line.color || null,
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
			return { id: names[index], name: names[index], color: colors[names[index]] || null, type: 'line', unit: '', min: stats.min, max: stats.max, avg: stats.avg, last: stats.last };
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
				color: pick(item, m.color, ['color']) || null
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
				return { id: s.id, name: s.name, value: toNumber(s[key]), color: s.color || null };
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
			categories.push({ id: String(row.id !== undefined ? row.id : name), name: String(name), value: value, color: (cell && cell.color) || null });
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

	// ------------------------------------------------------------
	// ZoomCharts settings builders (pure)...

	function colorAt(color, i) {
		return color || DEFAULT_COLORS[i % DEFAULT_COLORS.length];
	}

	// Converts "#RRGGBB" to a translucent rgba() fill for area series; other color strings are used as given...
	function translucent(color, alpha) {
		var m = /^#([0-9a-f]{6})$/i.exec(String(color));
		if (!m) return color;
		var n = parseInt(m[1], 16);
		return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
	}

	/**
	 * Builds TimeChart settings from normalized series.
	 *
	 * @param {object} normalized - Output of fromGraphData or fromInstanceData.
	 * @param {object} [opts] - type ('line' or 'columns'), area (fill every series), aggregation ('avg' default), height, title.
	 * @returns {object} TimeChart settings (without container).
	 */
	function timeChartSettings(normalized, opts) {
		var o = opts || {};
		var n = normalized || {};
		var values = n.values || [];
		var now = Date.now();
		var from = n.from || (values.length ? values[0][0] : now - 3600000);
		var last = values.length ? values[values.length - 1][0] : now;
		// ZoomCharts treats "to" as exclusive and rejects rows at or after it...
		var to = Math.max(n.to || last, last) + 1;
		var settings = {
			data: {
				units: ['s', 'm', 'h', 'd'],
				preloaded: { values: values, unit: 's', from: from, to: to, dataLimitFrom: from, dataLimitTo: to }
			},
			series: (n.series || []).map(function (s, i) {
				var color = colorAt(s.color, i);
				var filled = o.area || s.type === 'area' || s.type === 'stack';
				var series = {
					id: 'series' + i,
					type: o.type || 'line',
					name: s.name,
					data: { index: i + 1, aggregation: o.aggregation || 'avg' },
					style: { lineColor: color, lineWidth: 2 }
				};
				if (series.type === 'columns') series.style = { fillColor: color };
				else if (filled) series.style.fillColor = translucent(color, 0.35);
				if (s.type === 'stack') series.stack = 'stack';
				return series;
			}),
			legend: { enabled: (n.series || []).length > 0 }
		};
		if (n.unit || o.title) settings.valueAxis = { primary: { title: o.title || n.unit } };
		if (o.height) settings.area = { height: o.height };
		return settings;
	}

	/**
	 * Builds PieChart settings from slices.
	 *
	 * @param {Array<object>|object} slices - Output of toSlices, or fromWidgetData's { slices }.
	 * @param {object} [opts] - height.
	 * @returns {object} PieChart settings (without container).
	 */
	function pieChartSettings(slices, opts) {
		var o = opts || {};
		var list = Array.isArray(slices) ? slices : (slices && slices.slices) || [];
		var settings = {
			data: {
				preloaded: {
					subvalues: list.map(function (s, i) {
						return { id: String(s.id), name: s.name, value: s.value, style: { expandable: false, fillColor: colorAt(s.color, i) } };
					})
				}
			},
			legend: { enabled: true }
		};
		if (o.height) settings.area = { height: o.height };
		return settings;
	}

	/**
	 * Builds FacetChart (column chart) settings from categories.
	 *
	 * @param {Array<object>|object} categories - Output of toCategories, or fromWidgetData's { categories }.
	 * @param {object} [opts] - name (series name, default "Value"), color, type ('columns' default or 'line'), height.
	 * @returns {object} FacetChart settings (without container).
	 */
	function facetChartSettings(categories, opts) {
		var o = opts || {};
		var list = Array.isArray(categories) ? categories : (categories && categories.categories) || [];
		var type = o.type || 'columns';
		var color = o.color || colorAt(list.length && list[0].color, 0);
		var settings = {
			data: {
				preloaded: {
					subvalues: list.map(function (c) { return { id: String(c.id), name: c.name, value: c.value }; })
				}
			},
			series: [{
				id: 'series0',
				type: type,
				name: o.name || 'Value',
				data: { field: 'value' },
				style: type === 'columns' ? { fillColor: color } : { lineColor: color, lineWidth: 2 }
			}]
		};
		if (o.height) settings.area = { height: o.height };
		return settings;
	}

	/**
	 * Builds NetChart settings from nodes and links. Node colors come from node.color, then node.status
	 * (any value lm.getStatusColor accepts), then a default.
	 *
	 * @param {{nodes: Array<object>, links: Array<object>}} network - nodes ({ id, label|name, color, status, radius })
	 *   and links ({ id, from, to, label, color }).
	 * @param {object} [opts] - statusColor function (status, fallback), defaultColor, height.
	 * @returns {object} NetChart settings (without container).
	 */
	function netChartSettings(network, opts) {
		var o = opts || {};
		var net = network || {};
		var fallback = o.defaultColor || '#9E9E9E';
		var statusColor = o.statusColor || function () { return null; };
		var settings = {
			data: {
				preloaded: {
					nodes: (net.nodes || []).map(function (node) {
						var style = {
							label: String(node.label !== undefined ? node.label : (node.name !== undefined ? node.name : node.id)),
							fillColor: node.color || statusColor(node.status, null) || fallback
						};
						if (node.radius) style.radius = node.radius;
						return { id: String(node.id), style: style };
					}),
					links: (net.links || []).map(function (link) {
						var out = { id: String(link.id !== undefined ? link.id : link.from + '-' + link.to), from: String(link.from), to: String(link.to) };
						var style = {};
						if (link.label !== undefined) style.label = String(link.label);
						if (link.color) style.fillColor = link.color;
						if (Object.keys(style).length) out.style = style;
						return out;
					})
				}
			},
			interaction: { selection: { lockNodesOnMove: false } }
		};
		if (o.height) settings.area = { height: o.height };
		return settings;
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
		var cfg = { window: null, src: '' };
		var loadPromise = null;
		var licenseWarned = false;
		var expiredWarned = false;

		var charts = {
			version: VERSION,
			PINNED_ZOOMCHARTS_URL: PINNED_ZOOMCHARTS_URL,
			cleanZoomChartsKey: cleanZoomChartsKey,
			parseZoomChartsLicense: parseZoomChartsLicense,
			fromGraphData: fromGraphData,
			fromInstanceData: fromInstanceData,
			fromWidgetData: fromWidgetData,
			toCategories: toCategories,
			toSlices: toSlices,
			timeChartSettings: timeChartSettings,
			pieChartSettings: pieChartSettings,
			facetChartSettings: facetChartSettings,
			netChartSettings: function (network, opts) {
				return netChartSettings(network, deepMerge({ statusColor: lm.getStatusColor }, opts || {}));
			}
		};

		function win() {
			return cfg.window || root;
		}

		function fail(message, cause) {
			return new lm.LMError(message, { cause: cause });
		}

		/**
		 * Updates the charts settings and returns lm.charts.
		 *
		 * @param {object} options - window (replacement window, mainly for tests) and src (ZoomCharts URL to try first).
		 * @returns {object} lm.charts.
		 */
		charts.configure = function (options) {
			var o = options || {};
			if (o.window !== undefined) cfg.window = o.window;
			if (o.src !== undefined) cfg.src = o.src || '';
			return charts;
		};

		/**
		 * Returns details of the portal's ZoomCharts license without the key.
		 *
		 * @returns {object|null} { license, id, type, date, domain, expired, buildCutoff, coversHost, keyLength }, or null when missing.
		 */
		charts.zoomChartsLicense = function () {
			var license = lm.context.globalData('ZoomChartInfo.ZoomChartsLicense', null);
			var key = lm.context.globalData('ZoomChartInfo.ZoomChartsLicenseKey', null);
			if (!license || !key) return null;
			var info = parseZoomChartsLicense(license);
			var host = String(lm.context.portal() || '').toLowerCase();
			info.license = license;
			info.keyLength = cleanZoomChartsKey(key).length;
			info.coversHost = info.domain ? (host === info.domain.toLowerCase() || host.slice(-(info.domain.length + 1)) === '.' + info.domain.toLowerCase()) : null;
			return info;
		};

		// Sets the license globals ZoomCharts reads each time a chart is created...
		function applyLicense(w, o) {
			var license = o.license || lm.context.globalData('ZoomChartInfo.ZoomChartsLicense', null);
			var key = o.licenseKey || lm.context.globalData('ZoomChartInfo.ZoomChartsLicenseKey', null);
			if (!license || !key) {
				if (!licenseWarned) lm.warn('ZoomCharts license not found in LMGlobalData.ZoomChartInfo; charts will be covered by a "License key required" overlay.');
				licenseWarned = true;
				return;
			}
			w.ZoomChartsLicense = license;
			w.ZoomChartsLicenseKey = cleanZoomChartsKey(key);
			var info = parseZoomChartsLicense(license);
			if (info.expired && !expiredWarned) {
				lm.warn('ZoomCharts license ' + info.id + ' ended on ' + info.date + '; charts will show an expired-license banner.');
				expiredWarned = true;
			}
		}

		// Finds a ZoomCharts script URL loaded by the dashboard page, if it loads one as a separate file...
		function portalZoomChartsUrl() {
			var doc = lm.context.parentDocument();
			if (!doc) return '';
			try {
				var scripts = doc.querySelectorAll('script[src]');
				for (var i = 0; i < scripts.length; i++) {
					if (/zoomcharts[^/]*\.js(\?|$)/i.test(scripts[i].src)) return scripts[i].src;
				}
			} catch (e) {
				/* parent unreadable... */
			}
			return '';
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
		 * Loads ZoomCharts into this widget's window (once) and applies the portal's license.
		 *
		 * @param {object} [opts] - src (URL to try first), license and licenseKey (overrides).
		 * @returns {Promise<object>} The ZoomCharts namespace (TimeChart, PieChart, FacetChart, NetChart, ...).
		 */
		charts.loadZoomCharts = function (opts) {
			var o = opts || {};
			var w = win();
			applyLicense(w, o);
			if (w.ZoomCharts && w.ZoomCharts.TimeChart) return Promise.resolve(w.ZoomCharts);
			if (loadPromise) return loadPromise;
			var sources = [o.src, cfg.src, portalZoomChartsUrl(), PINNED_ZOOMCHARTS_URL].filter(function (src, i, all) {
				return src && all.indexOf(src) === i;
			});
			var errors = [];
			loadPromise = sources.reduce(function (chain, src) {
				return chain.then(function (ns) {
					if (ns) return ns;
					return loadScript(w, src).then(function () {
						if (w.ZoomCharts && w.ZoomCharts.TimeChart) {
							lm.debug('Loaded ZoomCharts ' + (w.ZoomCharts.PackageInfo ? w.ZoomCharts.PackageInfo.Version : '') + ' from ' + src);
							return w.ZoomCharts;
						}
						errors.push(src + ' loaded but did not define ZoomCharts');
						return null;
					}, function (e) {
						errors.push(e.message);
						return null;
					});
				});
			}, Promise.resolve(null)).then(function (ns) {
				if (ns) return ns;
				loadPromise = null;
				throw fail('Could not load ZoomCharts (' + errors.join('; ') + '). Check the portal\'s Content Security Policy and network access to the ZoomCharts CDN.');
			});
			return loadPromise;
		};

		function resolveContainer(container) {
			var el = typeof container === 'string' ? win().document.getElementById(container) : container;
			if (!el) throw fail('Chart container not found: ' + container);
			return el;
		}

		/**
		 * Creates a ZoomCharts chart and returns a handle. update(data) rebuilds the chart in place, so handle.chart
		 * changes after an update.
		 */
		async function render(typeName, build, container, data, opts) {
			var o = opts || {};
			var el = resolveContainer(container);
			var ns = await charts.loadZoomCharts(o.loader);
			var Ctor = ns[typeName];
			if (typeof Ctor !== 'function') throw fail('This ZoomCharts build has no ' + typeName + '.');
			var stopObserving = function () {};
			var handle = { chart: null };

			// ZoomCharts throws from remove() for charts it blocked (for example with a license overlay)...
			function removeChart() {
				if (!handle.chart) return;
				try {
					handle.chart.remove();
				} catch (e) {
					lm.debug('ZoomCharts remove() failed: ' + e.message);
				}
				handle.chart = null;
			}

			function create(input) {
				var settings = deepMerge(build(input, o), o.zoomcharts || {});
				settings.container = el;
				el.textContent = '';
				handle.chart = new Ctor(settings);
				return handle;
			}

			handle.update = function (input) {
				removeChart();
				return create(input);
			};
			handle.destroy = function () {
				stopObserving();
				removeChart();
			};
			create(data);
			if (o.autoResize !== false) {
				stopObserving = lm.context.observeSize(function () {
					if (handle.chart) handle.chart.updateSize();
				}, el);
			}
			return handle;
		}

		/**
		 * Draws a TimeChart from normalized series (fromGraphData / fromInstanceData).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {object} series - Normalized series.
		 * @param {object} [opts] - timeChartSettings options, zoomcharts (settings overrides), autoResize, loader.
		 * @returns {Promise<{chart: object, update: Function, destroy: Function}>} Chart handle.
		 */
		charts.timeChart = function (container, series, opts) {
			return render('TimeChart', timeChartSettings, container, series, opts);
		};

		/**
		 * Draws a PieChart from slices (toSlices or fromWidgetData's { slices }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} slices - Slices.
		 * @param {object} [opts] - pieChartSettings options, zoomcharts, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.pieChart = function (container, slices, opts) {
			return render('PieChart', pieChartSettings, container, slices, opts);
		};

		/**
		 * Draws a FacetChart (columns) from categories (toCategories or fromWidgetData's { categories }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} categories - Categories.
		 * @param {object} [opts] - facetChartSettings options, zoomcharts, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.facetChart = function (container, categories, opts) {
			return render('FacetChart', facetChartSettings, container, categories, opts);
		};

		/**
		 * Draws a NetChart from { nodes, links }. Nodes are colored by node.color or node.status (lm.getStatusColor).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {{nodes: Array, links: Array}} network - Nodes and links.
		 * @param {object} [opts] - netChartSettings options, zoomcharts, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.netChart = function (container, network, opts) {
			return render('NetChart', charts.netChartSettings, container, network, opts);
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
		PINNED_ZOOMCHARTS_URL: PINNED_ZOOMCHARTS_URL,
		cleanZoomChartsKey: cleanZoomChartsKey,
		parseZoomChartsLicense: parseZoomChartsLicense,
		fromGraphData: fromGraphData,
		fromInstanceData: fromInstanceData,
		fromWidgetData: fromWidgetData,
		toCategories: toCategories,
		toSlices: toSlices,
		timeChartSettings: timeChartSettings,
		pieChartSettings: pieChartSettings,
		facetChartSettings: facetChartSettings,
		netChartSettings: netChartSettings
	};

	if (root && root.lm) install(root.lm);
	else if (root && root.console) root.console.warn('lm-charts.js: load lm-sdk.js first; lm.charts was not installed.');

	if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
