/**
 * lm-charts.js - Apache ECharts helpers for the LogicMonitor custom widget SDK (lm-sdk.js).
 *
 * Optional add-on: load it after lm-sdk.js and it adds "lm.charts" to the global lm and to every instance made
 * with lm.create(). Single file, no build step, ES2017, ASCII only (same rules as lm-sdk.js).
 *
 *   var graph = await lm.getGraphData(deviceId, ddsId, instanceId, graphId, { start: start, end: end });
 *   await lm.charts.timeChart("chart", lm.charts.fromGraphData(graph));
 *
 * ECharts (https://echarts.apache.org, Apache-2.0) is loaded on first use from a pinned jsDelivr URL. It needs no
 * license key.
 */
(function (root) {
	'use strict';

	var VERSION = '1.0.0';

	var PINNED_ECHARTS_URL = 'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.min.js';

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
	// ECharts option builders (pure)...

	function colorAt(color, i) {
		return color || DEFAULT_COLORS[i % DEFAULT_COLORS.length];
	}

	/**
	 * Builds an ECharts time series option from normalized series.
	 *
	 * @param {object} normalized - Output of fromGraphData or fromInstanceData.
	 * @param {object} [opts] - type ('line' default or 'bar'), area (fill every series), title (value axis name),
	 *   zoom (false hides the zoom slider and wheel zoom).
	 * @returns {object} ECharts option.
	 */
	function timeChartOption(normalized, opts) {
		var o = opts || {};
		var n = normalized || {};
		var values = n.values || [];
		var list = n.series || [];
		var zoom = o.zoom !== false;
		var xAxis = { type: 'time' };
		if (n.from) xAxis.min = n.from;
		if (n.to) xAxis.max = n.to;
		var yAxis = { type: 'value' };
		if (o.title || n.unit) yAxis.name = o.title || n.unit;
		return {
			tooltip: { trigger: 'axis' },
			legend: { show: list.length > 0, type: 'scroll', top: 0 },
			grid: { top: 40, right: 24, bottom: zoom ? 64 : 32, left: 56 },
			xAxis: xAxis,
			yAxis: yAxis,
			dataZoom: zoom ? [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 8 }] : [],
			series: list.map(function (s, i) {
				var color = colorAt(s.color, i);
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
					series.lineStyle = { color: color, width: 2 };
					if (o.area || s.type === 'area' || s.type === 'stack') series.areaStyle = { opacity: 0.35 };
				}
				if (s.type === 'stack') series.stack = 'stack';
				return series;
			})
		};
	}

	/**
	 * Builds an ECharts pie option from slices.
	 *
	 * @param {Array<object>|object} slices - Output of toSlices, or fromWidgetData's { slices }.
	 * @param {object} [opts] - donut (true for a ring).
	 * @returns {object} ECharts option.
	 */
	function pieChartOption(slices, opts) {
		var o = opts || {};
		var list = Array.isArray(slices) ? slices : (slices && slices.slices) || [];
		return {
			tooltip: { trigger: 'item' },
			legend: { type: 'scroll', bottom: 0 },
			series: [{
				type: 'pie',
				radius: o.donut ? ['45%', '70%'] : '70%',
				center: ['50%', '45%'],
				data: list.map(function (s, i) {
					return { id: String(s.id), name: s.name, value: s.value, itemStyle: { color: colorAt(s.color, i) } };
				})
			}]
		};
	}

	/**
	 * Builds an ECharts bar option from categories. Each bar uses its category's color when it has one.
	 *
	 * @param {Array<object>|object} categories - Output of toCategories, or fromWidgetData's { categories }.
	 * @param {object} [opts] - name (series name, default "Value"), color (one color for every bar), horizontal.
	 * @returns {object} ECharts option.
	 */
	function barChartOption(categories, opts) {
		var o = opts || {};
		var list = Array.isArray(categories) ? categories : (categories && categories.categories) || [];
		var categoryAxis = { type: 'category', data: list.map(function (c) { return c.name; }) };
		var valueAxis = { type: 'value' };
		return {
			tooltip: { trigger: 'axis' },
			grid: { top: 24, right: 24, bottom: 32, left: o.horizontal ? 96 : 56 },
			xAxis: o.horizontal ? valueAxis : categoryAxis,
			yAxis: o.horizontal ? categoryAxis : valueAxis,
			series: [{
				id: 'series0',
				type: 'bar',
				name: o.name || 'Value',
				data: list.map(function (c) {
					return { value: c.value, itemStyle: { color: o.color || c.color || DEFAULT_COLORS[0] } };
				})
			}]
		};
	}

	/**
	 * Builds an ECharts graph (network diagram) option from nodes and links. Node colors come from node.color, then
	 * node.status (any value lm.getStatusColor accepts), then a default.
	 *
	 * @param {{nodes: Array<object>, links: Array<object>}} network - nodes ({ id, label|name, color, status, radius })
	 *   and links ({ id, from, to, label, color }).
	 * @param {object} [opts] - layout ('force' default or 'circular'), statusColor function (status, fallback), defaultColor.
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
			roam: true,
			draggable: true,
			label: { show: true, position: 'right' },
			data: (net.nodes || []).map(function (node) {
				return {
					id: String(node.id),
					name: String(node.label !== undefined ? node.label : (node.name !== undefined ? node.name : node.id)),
					symbolSize: node.radius ? node.radius * 2 : 24,
					itemStyle: { color: node.color || statusColor(node.status, null) || fallback }
				};
			}),
			links: (net.links || []).map(function (link) {
				var out = { source: String(link.from), target: String(link.to) };
				if (link.id !== undefined) out.id = String(link.id);
				if (link.label !== undefined) out.label = { show: true, formatter: String(link.label) };
				if (link.color) out.lineStyle = { color: link.color };
				return out;
			}),
			lineStyle: { width: 2, opacity: 0.8 }
		};
		if (layout === 'force') series.force = { repulsion: 200, edgeLength: 90 };
		return { tooltip: {}, series: [series] };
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

		var charts = {
			version: VERSION,
			PINNED_ECHARTS_URL: PINNED_ECHARTS_URL,
			fromGraphData: fromGraphData,
			fromInstanceData: fromInstanceData,
			fromWidgetData: fromWidgetData,
			toCategories: toCategories,
			toSlices: toSlices,
			timeChartOption: timeChartOption,
			pieChartOption: pieChartOption,
			barChartOption: barChartOption,
			networkChartOption: function (network, opts) {
				return networkChartOption(network, deepMerge({ statusColor: lm.getStatusColor }, opts || {}));
			}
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

		/**
		 * Updates the charts settings and returns lm.charts.
		 *
		 * @param {object} options - window (replacement window, mainly for tests) and src (ECharts URL to try first).
		 * @returns {object} lm.charts.
		 */
		charts.configure = function (options) {
			var o = options || {};
			if (o.window !== undefined) cfg.window = o.window;
			if (o.src !== undefined) cfg.src = o.src || '';
			return charts;
		};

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

		/**
		 * Creates an ECharts chart in a container and returns a handle with update(data) and destroy().
		 */
		async function render(build, container, data, opts) {
			var o = opts || {};
			var el = resolveContainer(container);
			var echarts = await charts.loadECharts(o.loader);
			var existing = echarts.getInstanceByDom ? echarts.getInstanceByDom(el) : null;
			if (existing) existing.dispose();
			el.textContent = '';
			var chart = echarts.init(el, o.theme || null, { renderer: o.renderer || 'canvas' });
			var stopObserving = function () {};

			function option(input) {
				return deepMerge(build(input, o), o.echarts || {});
			}

			var handle = { chart: chart };
			handle.update = function (input) {
				if (handle.chart) handle.chart.setOption(option(input), { notMerge: true });
				return handle;
			};
			handle.destroy = function () {
				stopObserving();
				if (handle.chart && !(handle.chart.isDisposed && handle.chart.isDisposed())) handle.chart.dispose();
				handle.chart = null;
			};
			chart.setOption(option(data));
			if (o.autoResize !== false) {
				stopObserving = lm.context.observeSize(function () {
					if (handle.chart) handle.chart.resize();
				}, el);
			}
			return handle;
		}

		/**
		 * Draws a time series chart from normalized series (fromGraphData / fromInstanceData).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {object} series - Normalized series.
		 * @param {object} [opts] - timeChartOption options, echarts (option overrides), theme, renderer, autoResize, loader.
		 * @returns {Promise<{chart: object, update: Function, destroy: Function}>} Chart handle.
		 */
		charts.timeChart = function (container, series, opts) {
			return render(timeChartOption, container, series, opts);
		};

		/**
		 * Draws a pie chart from slices (toSlices or fromWidgetData's { slices }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} slices - Slices.
		 * @param {object} [opts] - pieChartOption options, echarts, theme, renderer, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.pieChart = function (container, slices, opts) {
			return render(pieChartOption, container, slices, opts);
		};

		/**
		 * Draws a bar chart from categories (toCategories or fromWidgetData's { categories }).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {Array|object} categories - Categories.
		 * @param {object} [opts] - barChartOption options, echarts, theme, renderer, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.barChart = function (container, categories, opts) {
			return render(barChartOption, container, categories, opts);
		};

		/**
		 * Draws a network diagram from { nodes, links }. Nodes are colored by node.color or node.status (lm.getStatusColor).
		 *
		 * @param {string|Element} container - Element or element id.
		 * @param {{nodes: Array, links: Array}} network - Nodes and links.
		 * @param {object} [opts] - networkChartOption options, echarts, theme, renderer, autoResize, loader.
		 * @returns {Promise<object>} Chart handle.
		 */
		charts.networkChart = function (container, network, opts) {
			return render(charts.networkChartOption, container, network, opts);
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
		timeChartOption: timeChartOption,
		pieChartOption: pieChartOption,
		barChartOption: barChartOption,
		networkChartOption: networkChartOption
	};

	if (root && root.lm) install(root.lm);
	else if (root && root.console) root.console.warn('lm-charts.js: load lm-sdk.js first; lm.charts was not installed.');

	if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
