'use strict';

// Unit tests for lm-charts.js. Run with: node --test sdk/test
// Fixtures follow LogicMonitor's documented response shapes; replace them with sanitized dumps from
// examples/chart-data-probe.html when available.
const test = require('node:test');
const assert = require('node:assert');
const lmDefault = require('../lm-sdk.js');
const charts = require('../lm-charts.js');
const graphData = require('./fixtures/graph-data.json');
const instanceData = require('./fixtures/instance-data.json');
const widgetData = require('./fixtures/widget-data.json');

/**
 * Builds a fake widget window whose document records injected scripts, with a ResizeObserver that tests can trigger.
 *
 * @param {object} [opts] - onScript (script element, window => void, called after append), parent (extra parent window properties).
 * @returns {{win: object, scripts: Array, elements: object, observers: Array}} Fake window, scripts, elements and observers.
 */
function makeWindow(opts) {
	const o = opts || {};
	const scripts = [];
	const elements = {};
	const observers = [];
	const head = {
		appendChild(el) {
			scripts.push(el);
			setTimeout(() => (o.onScript ? o.onScript(el, win) : el.onload()), 0);
		}
	};
	const win = {
		location: { pathname: '/widget', hostname: 'acme.logicmonitor.com' },
		document: {
			head,
			createElement: (tag) => ({ tagName: tag.toUpperCase() }),
			getElementById: (id) => elements[id] || null,
			documentElement: {}
		},
		parent: {
			location: { pathname: '/santaba/uiv4/dashboards/dashboards-1', hostname: 'acme.logicmonitor.com' },
			LMGlobalData: {},
			document: { querySelectorAll: () => [] }
		},
		requestAnimationFrame: (cb) => cb(),
		ResizeObserver: function (callback) {
			this.callback = callback;
			this.disconnected = false;
			this.observe = (el) => { this.element = el; };
			this.disconnect = () => { this.disconnected = true; };
			observers.push(this);
		}
	};
	Object.assign(win.parent, o.parent || {});
	return { win, scripts, elements, observers };
}

/**
 * Creates a stub Highcharts namespace whose charts record their config, update, reflow and destroy calls.
 *
 * @param {object} [opts] - networkgraph (true to include the networkgraph series type).
 * @returns {object} Namespace with chart(), charts and seriesTypes.
 */
function stubHighcharts(opts) {
	const H = {
		version: '11.4.8',
		seriesTypes: { line: {}, area: {}, column: {}, bar: {}, pie: {} },
		charts: [],
		chart(el, config) {
			const chart = {
				renderTo: el, config, updates: [], reflowed: 0, destroyed: false,
				update(cfg, redraw, oneToOne) { this.updates.push({ cfg, redraw, oneToOne }); },
				reflow() { this.reflowed++; },
				destroy() { this.destroyed = true; H.charts[H.charts.indexOf(this)] = undefined; }
			};
			H.charts.push(chart);
			return chart;
		}
	};
	if (opts && opts.networkgraph) H.seriesTypes.networkgraph = {};
	return H;
}

/**
 * Creates a stub echarts namespace whose charts record setOption, resize and dispose calls.
 *
 * @returns {object} Namespace with init, getInstanceByDom, version and a created list.
 */
function stubECharts() {
	const created = [];
	return {
		version: '6.1.0',
		created,
		init(el, theme, opts) {
			const chart = {
				el, theme, opts, calls: [], resized: 0, disposed: false,
				setOption(option, flags) { this.calls.push({ option, flags }); },
				resize() { this.resized++; },
				dispose() { this.disposed = true; },
				isDisposed() { return this.disposed; }
			};
			created.push(chart);
			return chart;
		},
		getInstanceByDom(el) {
			return created.find((c) => c.el === el && !c.disposed) || null;
		}
	};
}

function makeLM(win) {
	const lm = lmDefault.create({ window: win, logLevel: 'silent' });
	lm.charts.configure({ window: win });
	return lm;
}

test('lm.charts is installed on the default instance and on lm.create() instances', () => {
	assert.ok(lmDefault.charts);
	const other = lmDefault.create({ logLevel: 'silent' });
	assert.ok(other.charts);
	assert.notStrictEqual(other.charts, lmDefault.charts);
	assert.ok(other.create({ logLevel: 'silent' }).charts);
});

test('fromGraphData builds rows, skips hidden lines and maps missing values to null', () => {
	const n = charts.fromGraphData(graphData);
	assert.strictEqual(n.kind, 'series');
	assert.strictEqual(n.title, 'Throughput');
	assert.strictEqual(n.unit, 'bps');
	assert.deepStrictEqual(n.series.map((s) => s.name), ['Inbound', 'Outbound']);
	assert.deepStrictEqual(n.values[2], [1700000120000, null, null]);
	assert.deepStrictEqual(n.values[1], [1700000060000, 100, null]);
	assert.strictEqual(n.from, 1700000000000);
	assert.strictEqual(n.to, 1700000240000);
	assert.strictEqual(n.series[0].type, 'area');
	// LogicMonitor returns hex colors without "#"...
	assert.deepStrictEqual(n.series.map((s) => s.color), ['#2196F3', '#4CAF50']);
	assert.strictEqual(n.series[0].avg, 150);
	assert.strictEqual(n.series[0].last, 150);
	// Stats are computed when LogicMonitor reports NaN...
	assert.deepStrictEqual([n.series[1].min, n.series[1].max, n.series[1].avg], [10, 40, 80 / 3]);
	assert.strictEqual(charts.fromGraphData(graphData, { includeHidden: true }).series.length, 3);
});

test('normalizeColor adds "#" to bare hex colors and leaves other colors alone', () => {
	assert.strictEqual(charts.normalizeColor('00D6FF'), '#00D6FF');
	assert.strictEqual(charts.normalizeColor(' c0c0c0 '), '#c0c0c0');
	assert.strictEqual(charts.normalizeColor('fff'), '#fff');
	assert.strictEqual(charts.normalizeColor('89A54E80'), '#89A54E80');
	assert.strictEqual(charts.normalizeColor('#31FF47'), '#31FF47');
	assert.strictEqual(charts.normalizeColor('red'), 'red');
	assert.strictEqual(charts.normalizeColor('rgb(1, 2, 3)'), 'rgb(1, 2, 3)');
	assert.strictEqual(charts.normalizeColor('12345'), '12345');
	assert.strictEqual(charts.normalizeColor(''), null);
	assert.strictEqual(charts.normalizeColor(null), null);
	// Builders normalize colors passed in directly, too...
	assert.strictEqual(charts.timeChartOption({ series: [{ name: 'A', color: '00D6FF' }], values: [] }).series[0].lineStyle.color, '#00D6FF');
	assert.strictEqual(charts.timeChartConfig({ series: [{ name: 'A', color: '00D6FF' }], values: [] }).series[0].color, '#00D6FF');
	assert.strictEqual(charts.barChartOption([{ name: 'A', value: 1, color: 'C0C0C0' }]).series[0].data[0].itemStyle.color, '#C0C0C0');
	assert.strictEqual(charts.barChartConfig([{ name: 'A', value: 1 }], { color: '89A54E' }).series[0].data[0].color, '#89A54E');
	assert.strictEqual(charts.networkChartOption({ nodes: [{ id: 1, color: '31FF47' }], links: [{ from: 1, to: 1, color: 'fff' }] }).series[0].links[0].lineStyle.color, '#fff');
});

test('formatValue uses SI prefixes, limits decimals and adds the unit', () => {
	assert.strictEqual(charts.formatValue(18153745.2064, 'bps'), '18.15 Mbps');
	assert.strictEqual(charts.formatValue(46089638.4), '46.09M');
	assert.strictEqual(charts.formatValue(150000000), '150M');
	assert.strictEqual(charts.formatValue(123.456, 'ms'), '123.5 ms');
	assert.strictEqual(charts.formatValue(0.12345), '0.12');
	assert.strictEqual(charts.formatValue(-2500, 'bps'), '-2.5 kbps');
	assert.strictEqual(charts.formatValue(45.678, '%'), '45.68%');
	assert.strictEqual(charts.formatValue('12'), '12');
	// The optional decimals argument lowers the limit, but never raises it...
	assert.strictEqual(charts.formatValue(15129834.2, '', 1), '15.1M');
	assert.strictEqual(charts.formatValue(33712.9, 'bps', 0), '34 kbps');
	assert.strictEqual(charts.formatValue(0.12345, '', 5), '0.12');
	assert.strictEqual(charts.formatValue(null, 'bps'), '-');
	assert.strictEqual(charts.formatValue('No Data'), '-');
});

test('chart builders format tooltip values and sample large ECharts lines', () => {
	const series = charts.fromGraphData(graphData);
	const option = charts.timeChartOption(series);
	assert.strictEqual(option.tooltip.valueFormatter(18153745.2064), '18.15 Mbps');
	assert.strictEqual(option.yAxis.axisLabel.formatter(50000000), '50M');
	assert.strictEqual(option.series[0].sampling, 'lttb');
	assert.strictEqual(charts.timeChartOption(series, { unit: '' }).tooltip.valueFormatter(2500), '2.5k');

	const point = { color: '#00D6FF', y: 18153745.2064, series: { name: 'Inbound' } };
	const line = charts.timeChartConfig(series).tooltip.pointFormatter.call(point);
	assert.strictEqual(line, '<span style="color:#00D6FF">\u25CF</span> Inbound: <b>18.15 Mbps</b><br/>');
	const slice = charts.pieChartConfig([], { unit: 'alerts' }).tooltip.pointFormatter.call({ color: 'red', y: 3, percentage: 37.5, series: { name: 'Value' } });
	assert.strictEqual(slice, '<span style="color:red">\u25CF</span> Value: <b>3 alerts</b> (37.5%)<br/>');
	assert.match(charts.barChartConfig([]).tooltip.pointFormatter.call(point), /<b>18\.15M<\/b>/);
	assert.strictEqual(charts.pieChartOption([], { unit: 'alerts' }).tooltip.valueFormatter(3), '3 alerts');
	assert.strictEqual(charts.barChartOption([]).tooltip.valueFormatter(1500), '1.5k');
});

test('fromGraphData converts second timestamps to milliseconds and tolerates empty input', () => {
	assert.deepStrictEqual(charts.fromGraphData(widgetData.cgraph).values, [[1700000000000, 10], [1700000060000, 20]]);
	assert.deepStrictEqual(charts.fromGraphData(null), { kind: 'series', title: '', unit: '', series: [], values: [], from: null, to: null });
});

test('fromInstanceData sorts rows ascending and filters datapoints', () => {
	const n = charts.fromInstanceData(instanceData, { datapoints: 'InOctets, OutOctets', colors: { InOctets: '#123456' } });
	assert.strictEqual(n.title, 'SNMP_Network_Interfaces');
	assert.deepStrictEqual(n.series.map((s) => s.name), ['InOctets', 'OutOctets']);
	assert.deepStrictEqual(n.values, [[1700000000000, 100, 10], [1700000060000, null, 20], [1700000120000, 300, 30]]);
	assert.strictEqual(n.series[0].color, '#123456');
	assert.deepStrictEqual([n.series[0].avg, n.series[0].last, n.series[1].max], [200, 300, 30]);
	assert.strictEqual(charts.fromInstanceData(instanceData).series.length, 3);
});

test('toSlices maps fields, supports functions and skips non-numeric values', () => {
	assert.deepStrictEqual(charts.toSlices(widgetData.pieChart.pieChartData), [
		{ id: 'Critical', name: 'Critical', value: 3, color: '#DA331A' },
		{ id: 'Error', name: 'Error', value: 5, color: '#F57202' }
	]);
	const custom = charts.toSlices([{ sev: 4, n: 2 }], { label: 'sev', value: (i) => i.n * 10, color: () => '#fff' });
	assert.deepStrictEqual(custom, [{ id: '4', name: '4', value: 20, color: '#fff' }]);
});

test('toCategories ranks series by a statistic', () => {
	const n = charts.fromGraphData(graphData);
	assert.deepStrictEqual(charts.toCategories(n, 'max').map((c) => [c.name, c.value]), [['Inbound', 300], ['Outbound', 40]]);
	assert.deepStrictEqual(charts.toCategories(n, 'last', { order: 'asc', limit: 1 }).map((c) => c.name), ['Outbound']);
	assert.strictEqual(charts.toCategories([{ name: 'a', value: 1 }, { name: 'b', value: 2 }])[0].name, 'b');
});

test('fromWidgetData dispatches by widget type', () => {
	assert.strictEqual(charts.fromWidgetData(widgetData.cgraph).kind, 'series');
	const pie = charts.fromWidgetData(widgetData.pieChart);
	assert.strictEqual(pie.kind, 'slices');
	assert.strictEqual(pie.slices.length, 2);
	const big = charts.fromWidgetData(widgetData.bigNumber);
	assert.deepStrictEqual(big.categories.map((c) => [c.name, c.value]), [['Devices', 42], ['Alerts', 7]]);
	const table = charts.fromWidgetData(widgetData.table);
	assert.deepStrictEqual(table.categories.map((c) => [c.name, c.value]), [['eth0', 100]]);
	assert.deepStrictEqual(charts.fromWidgetData(widgetData.table, { column: 'Out' }).categories.map((c) => c.value), [5, 9]);
	assert.throws(() => charts.fromWidgetData(widgetData.unsupported), (e) => e.name === 'LMError' && /Unsupported widget data type: alert/.test(e.message));
});

test('timeChartOption builds [t, v] pairs with null gaps, colors, fills, stacks and zoom', () => {
	const n = charts.fromGraphData(graphData);
	n.series[1].type = 'stack';
	const opt = charts.timeChartOption(n);
	assert.deepStrictEqual(opt.xAxis, { type: 'time', min: n.from, max: n.to });
	assert.strictEqual(opt.yAxis.name, 'bps');
	assert.strictEqual(opt.series.length, 2);
	const [inbound, outbound] = opt.series;
	assert.strictEqual(inbound.type, 'line');
	assert.strictEqual(inbound.name, 'Inbound');
	assert.strictEqual(inbound.connectNulls, false);
	assert.deepStrictEqual(inbound.data[2], [1700000120000, null]);
	assert.deepStrictEqual(outbound.data[1], [1700000060000, null]);
	assert.strictEqual(inbound.data.length, n.values.length);
	assert.strictEqual(inbound.itemStyle.color, n.series[0].color || '#2196F3');
	assert.ok(inbound.areaStyle);
	assert.strictEqual(inbound.stack, undefined);
	assert.strictEqual(outbound.stack, 'stack');
	assert.ok(outbound.areaStyle);
	assert.deepStrictEqual(opt.dataZoom.map((z) => z.type), ['inside', 'slider']);
	assert.strictEqual(opt.dataZoom[0].zoomOnMouseWheel, 'alt');
	assert.strictEqual(opt.dataZoom[0].moveOnMouseWheel, false);
	assert.strictEqual(charts.timeChartOption(n, { wheelZoom: 'ctrl' }).dataZoom[0].zoomOnMouseWheel, 'ctrl');
	assert.strictEqual(charts.timeChartOption(n, { wheelZoom: true }).dataZoom[0].zoomOnMouseWheel, true);
	assert.strictEqual(charts.timeChartOption(n, { wheelZoom: false }).dataZoom[0].zoomOnMouseWheel, false);
	assert.strictEqual(charts.timeChartOption(n, { wheelZoom: 'meta' }).dataZoom[0].zoomOnMouseWheel, 'alt');
	assert.strictEqual(opt.tooltip.trigger, 'axis');

	const bars = charts.timeChartOption(n, { type: 'bar', zoom: false, title: 'Bits' });
	assert.strictEqual(bars.series[0].type, 'bar');
	assert.strictEqual(bars.series[0].areaStyle, undefined);
	assert.deepStrictEqual(bars.dataZoom, []);
	assert.strictEqual(bars.yAxis.name, 'Bits');

	const plain = charts.timeChartOption({ series: [{ name: 'A', type: 'line' }], values: [[1, 2]] });
	assert.strictEqual(plain.series[0].areaStyle, undefined);
	assert.strictEqual(plain.series[0].itemStyle.color, '#2196F3');
	assert.ok(charts.timeChartOption({ series: [{ name: 'A', type: 'line' }], values: [] }, { area: true }).series[0].areaStyle);
	assert.deepStrictEqual(charts.timeChartOption(null).series, []);
});

test('pieChartOption and barChartOption map slices and categories with per-item colors', () => {
	const pie = charts.pieChartOption(charts.fromWidgetData(widgetData.pieChart));
	assert.strictEqual(pie.series[0].type, 'pie');
	assert.deepStrictEqual(pie.series[0].data[0], { id: 'Critical', name: 'Critical', value: 3, itemStyle: { color: '#DA331A' } });
	assert.strictEqual(pie.series[0].radius, '70%');
	assert.deepStrictEqual(charts.pieChartOption([], { donut: true }).series[0].radius, ['45%', '70%']);

	const categories = [{ id: 'a', name: 'A', value: 1, color: '#DA331A' }, { id: 'b', name: 'B', value: 2, color: null }];
	const bar = charts.barChartOption(categories, { name: 'Avg' });
	assert.deepStrictEqual(bar.xAxis, { type: 'category', data: ['A', 'B'] });
	assert.strictEqual(bar.yAxis.type, 'value');
	assert.strictEqual(bar.yAxis.axisLabel.formatter(50000000), '50M');
	assert.strictEqual(bar.series[0].name, 'Avg');
	assert.deepStrictEqual(bar.series[0].data, [{ value: 1, itemStyle: { color: '#DA331A' } }, { value: 2, itemStyle: { color: '#2196F3' } }]);
	const horizontal = charts.barChartOption({ categories }, { horizontal: true, color: '#111111' });
	assert.deepStrictEqual(horizontal.yAxis.data, ['A', 'B']);
	assert.strictEqual(horizontal.xAxis.type, 'value');
	assert.deepStrictEqual(horizontal.series[0].data.map((d) => d.itemStyle.color), ['#111111', '#111111']);
});

test('networkChartOption builds graph nodes and links, coloring nodes by status', () => {
	const opt = lmDefault.charts.networkChartOption({
		nodes: [{ id: 1, name: 'core', status: 'critical', radius: 20 }, { id: 2, label: 'edge', color: '#abcdef' }, { id: 3 }],
		links: [{ from: 1, to: 2, label: 'uplink', color: '#222222' }, { id: 'l2', from: 2, to: 3 }]
	});
	const series = opt.series[0];
	assert.strictEqual(series.type, 'graph');
	assert.strictEqual(series.layout, 'force');
	assert.strictEqual(series.roam, true);
	assert.strictEqual(lmDefault.charts.networkChartOption({ nodes: [], links: [] }, { wheelZoom: false }).series[0].roam, 'move');
	assert.deepStrictEqual(series.data.map((x) => [x.id, x.name, x.symbolSize, x.itemStyle.color]), [
		['1', 'core', 40, '#DA331A'], ['2', 'edge', 24, '#abcdef'], ['3', '3', 24, '#9E9E9E']
	]);
	assert.deepStrictEqual(series.links, [
		{ source: '1', target: '2', label: { show: true, formatter: 'uplink' }, lineStyle: { color: '#222222' } },
		{ source: '2', target: '3', id: 'l2' }
	]);
	const circular = charts.networkChartOption({ nodes: [{ id: 'x', status: 'critical' }] }, { layout: 'circular' });
	assert.strictEqual(circular.series[0].layout, 'circular');
	assert.strictEqual(circular.series[0].force, undefined);
	// Without an SDK instance there is no status lookup, so status falls back to the default color...
	assert.strictEqual(circular.series[0].data[0].itemStyle.color, '#9E9E9E');
});

test('loadECharts loads once and shares concurrent calls', async () => {
	const ec = stubECharts();
	const { win, scripts } = makeWindow({ onScript: (el, w) => { w.echarts = ec; el.onload(); } });
	const lm = makeLM(win);
	const results = await Promise.all([lm.charts.loadECharts(), lm.charts.loadECharts()]);
	assert.strictEqual(results[0], ec);
	assert.strictEqual(results[1], ec);
	assert.strictEqual(scripts.length, 1);
	assert.strictEqual(scripts[0].src, charts.PINNED_ECHARTS_URL);
	assert.strictEqual(await lm.charts.loadECharts(), ec);
	assert.strictEqual(scripts.length, 1);
});

test('loadECharts reuses an echarts global that is already loaded', async () => {
	const ec = stubECharts();
	const { win, scripts } = makeWindow();
	win.echarts = ec;
	assert.strictEqual(await makeLM(win).charts.loadECharts(), ec);
	assert.strictEqual(scripts.length, 0);
});

test('loadECharts tries the given and configured sources first, then falls back to the pinned build', async () => {
	const ec = stubECharts();
	const { win, scripts } = makeWindow({
		onScript: (el, w) => {
			if (/blocked/.test(el.src)) return el.onerror();
			if (/empty/.test(el.src)) return el.onload();
			w.echarts = ec;
			el.onload();
		}
	});
	const lm = makeLM(win);
	lm.charts.configure({ src: 'https://example.com/empty/echarts.js' });
	assert.strictEqual(await lm.charts.loadECharts({ src: 'https://example.com/blocked/echarts.js' }), ec);
	assert.deepStrictEqual(scripts.map((s) => s.src), ['https://example.com/blocked/echarts.js', 'https://example.com/empty/echarts.js', charts.PINNED_ECHARTS_URL]);
});

test('loadECharts throws an LMError when every source fails, and can retry', async () => {
	let fail = true;
	const ec = stubECharts();
	const { win, scripts } = makeWindow({ onScript: (el, w) => { if (fail) return el.onerror(); w.echarts = ec; el.onload(); } });
	const lm = makeLM(win);
	await assert.rejects(lm.charts.loadECharts(), (e) => e instanceof lmDefault.LMError && /Could not load ECharts \(Failed to load https:\/\/cdn\.jsdelivr\.net/.test(e.message));
	fail = false;
	assert.strictEqual(await lm.charts.loadECharts(), ec);
	assert.strictEqual(scripts.length, 2);
});

test('renderers init charts in the container, merge overrides, update, resize and destroy', async () => {
	const ec = stubECharts();
	const { win, elements, observers } = makeWindow();
	win.echarts = ec;
	elements.chart = { textContent: 'Loading...' };
	const lm = makeLM(win);
	const handle = await lm.charts.timeChart('chart', charts.fromGraphData(graphData), {
		theme: 'dark', renderer: 'svg', echarts: { legend: { show: false }, title: { text: 'T' } }
	});
	const chart = handle.chart;
	assert.strictEqual(chart.el, elements.chart);
	assert.strictEqual(elements.chart.textContent, '');
	assert.strictEqual(chart.theme, 'dark');
	assert.deepStrictEqual(chart.opts, { renderer: 'svg' });
	const first = chart.calls[0].option;
	assert.strictEqual(first.legend.show, false);
	assert.strictEqual(first.legend.type, 'scroll');
	assert.deepStrictEqual(first.title, { text: 'T' });
	assert.strictEqual(first.series.length, 2);

	assert.strictEqual(handle.update(charts.fromInstanceData(instanceData)), handle);
	assert.strictEqual(handle.chart, chart);
	assert.deepStrictEqual(chart.calls[1].flags, { notMerge: true });
	assert.strictEqual(chart.calls[1].option.series.length, 3);
	assert.deepStrictEqual(chart.calls[1].option.title, { text: 'T' });

	assert.strictEqual(observers.length, 1);
	assert.strictEqual(observers[0].element, elements.chart);
	observers[0].callback();
	assert.strictEqual(chart.resized, 1);

	handle.destroy();
	assert.ok(chart.disposed);
	assert.ok(observers[0].disconnected);
	assert.strictEqual(handle.chart, null);
	handle.destroy();
	handle.update({});

	const pie = await lm.charts.pieChart(elements.chart, [{ id: 'a', name: 'A', value: 1 }]);
	assert.strictEqual(pie.chart.opts.renderer, 'canvas');
	assert.strictEqual(pie.chart.calls[0].option.series[0].type, 'pie');
	// A second render in the same container destroys the first chart's handle...
	const pieChart = pie.chart;
	const bar = await lm.charts.barChart(elements.chart, [{ id: 'a', name: 'A', value: 1 }], { autoResize: false });
	assert.ok(pieChart.disposed);
	assert.strictEqual(pie.chart, null);
	assert.ok(observers[1].disconnected);
	assert.strictEqual(bar.chart.calls[0].option.series[0].type, 'bar');
	assert.strictEqual(observers.length, 2);
	const net = await lm.charts.networkChart(elements.chart, { nodes: [{ id: 'n', status: 'warning' }], links: [] });
	assert.strictEqual(net.chart.calls[0].option.series[0].data[0].itemStyle.color, '#F5CA1E');
	await assert.rejects(lm.charts.timeChart('nope', {}), (e) => e instanceof lmDefault.LMError && /Chart container not found: nope/.test(e.message));
});

test('timeChartConfig builds datetime [t, v] pairs with null gaps, areas, stacks, columns and zoom', () => {
	const n = charts.fromGraphData(graphData);
	n.series[1].type = 'stack';
	const cfg = charts.timeChartConfig(n);
	assert.deepStrictEqual(cfg.xAxis, { type: 'datetime', min: n.from, max: n.to });
	assert.strictEqual(cfg.yAxis.title.text, 'bps');
	assert.strictEqual(cfg.time.useUTC, false);
	assert.strictEqual(cfg.credits.enabled, false);
	assert.strictEqual(cfg.title.text, null);
	assert.strictEqual(cfg.chart.zooming.type, 'x');
	assert.strictEqual(cfg.chart.zoomType, 'x');
	const [inbound, outbound] = cfg.series;
	assert.strictEqual(inbound.type, 'area');
	assert.strictEqual(inbound.name, 'Inbound');
	assert.strictEqual(inbound.color, n.series[0].color || '#2196F3');
	assert.deepStrictEqual(inbound.data[2], [1700000120000, null]);
	assert.deepStrictEqual(outbound.data[1], [1700000060000, null]);
	assert.strictEqual(inbound.stacking, undefined);
	assert.strictEqual(outbound.type, 'area');
	assert.strictEqual(outbound.stacking, 'normal');
	assert.strictEqual(cfg.plotOptions.series.connectNulls, false);

	const columns = charts.timeChartConfig(n, { type: 'bar', zoom: false, title: 'Bits' });
	assert.strictEqual(columns.series[0].type, 'column');
	assert.deepStrictEqual(columns.chart, {});
	assert.strictEqual(columns.yAxis.title.text, 'Bits');
	const plain = charts.timeChartConfig({ series: [{ name: 'A', type: 'line' }], values: [[1, 2]] });
	assert.strictEqual(plain.series[0].type, 'line');
	assert.strictEqual(plain.series[0].color, '#2196F3');
	assert.strictEqual(charts.timeChartConfig({ series: [{ name: 'A', type: 'line' }], values: [] }, { area: true }).series[0].type, 'area');
	assert.deepStrictEqual(charts.timeChartConfig(null).series, []);
});

test('pieChartConfig and barChartConfig map slices and categories with per-point colors', () => {
	const pie = charts.pieChartConfig(charts.fromWidgetData(widgetData.pieChart));
	assert.strictEqual(pie.series[0].type, 'pie');
	assert.deepStrictEqual(pie.series[0].data[0], { id: 'Critical', name: 'Critical', y: 3, color: '#DA331A' });
	assert.strictEqual(pie.series[0].innerSize, undefined);
	assert.strictEqual(charts.pieChartConfig([], { donut: true }).series[0].innerSize, '50%');

	const categories = [{ id: 'a', name: 'A', value: 1, color: '#DA331A' }, { id: 'b', name: 'B', value: 2, color: null }];
	const bar = charts.barChartConfig(categories, { name: 'Avg' });
	assert.deepStrictEqual(bar.xAxis.categories, ['A', 'B']);
	assert.strictEqual(bar.series[0].type, 'column');
	assert.strictEqual(bar.series[0].name, 'Avg');
	assert.deepStrictEqual(bar.series[0].data, [{ y: 1, color: '#DA331A' }, { y: 2, color: '#2196F3' }]);
	const horizontal = charts.barChartConfig({ categories }, { horizontal: true, color: '#111111' });
	assert.strictEqual(horizontal.series[0].type, 'bar');
	assert.deepStrictEqual(horizontal.series[0].data.map((d) => d.color), ['#111111', '#111111']);
});

test('networkChartConfig builds networkgraph nodes and links, coloring nodes by status', () => {
	const cfg = lmDefault.charts.networkChartConfig({
		nodes: [{ id: 1, name: 'core', status: 'critical', radius: 20 }, { id: 2, label: 'edge', color: '#abcdef' }, { id: 3 }],
		links: [{ from: 1, to: 2, label: 'uplink', color: '#222222' }, { id: 'l2', from: 2, to: 3 }]
	});
	const series = cfg.series[0];
	assert.strictEqual(series.type, 'networkgraph');
	assert.deepStrictEqual(series.nodes.map((x) => [x.id, x.name, x.color, x.marker.radius]), [
		['1', 'core', '#DA331A', 20], ['2', 'edge', '#abcdef', 12], ['3', '3', '#9E9E9E', 12]
	]);
	assert.deepStrictEqual(series.data, [{ from: '1', to: '2', label: 'uplink', color: '#222222' }, { from: '2', to: '3', id: 'l2' }]);
	assert.strictEqual(series.dataLabels.linkFormat, '{point.options.label}');
	assert.strictEqual(charts.networkChartConfig({ nodes: [{ id: 'x', status: 'critical' }] }).series[0].nodes[0].color, '#9E9E9E');
});

test('gauge builders keep the needle on the scale, label the actual value and color the scale with bands', () => {
	const opt = charts.gaugeChartOption({ value: 250, name: 'CPU' }, { max: 200, unit: '%' });
	const series = opt.series[0];
	assert.strictEqual(series.type, 'gauge');
	assert.deepStrictEqual([series.min, series.max, series.startAngle, series.endAngle], [0, 200, 180, 0]);
	assert.deepStrictEqual(series.data, [{ value: 200, name: 'CPU' }]);
	assert.strictEqual(series.detail.formatter(), '250%');
	assert.strictEqual(opt.tooltip.formatter(), 'CPU: 250%');
	assert.deepStrictEqual(series.axisLine.lineStyle.color, [[0.6, '#55BF3B'], [0.8, '#DDDF0D'], [1, '#DF5353']]);

	// Gaps between bands show the track, and bands are kept on the scale and sorted...
	const banded = charts.gaugeChartOption(5, { min: 0, max: 10, bands: [{ from: 8, to: 20, color: 'f00' }, { from: 2, to: 4, color: '#0f0' }] });
	assert.deepStrictEqual(banded.series[0].axisLine.lineStyle.color, [[0.2, '#E0E0E0'], [0.4, '#0f0'], [0.8, '#E0E0E0'], [1, '#f00']]);
	assert.deepStrictEqual(charts.gaugeChartOption(5, { bands: false }).series[0].axisLine.lineStyle.color, [[1, '#E0E0E0']]);
	// No data puts the needle at the minimum; the gauge object's scale wins over opts, and a bad scale is fixed...
	const empty = charts.gaugeChartOption({ value: 'No Data', min: 10, max: 10 }, { min: 0, max: 50 }).series[0];
	assert.deepStrictEqual([empty.min, empty.max, empty.data[0].value, empty.detail.formatter()], [10, 11, 10, '-']);

	const cfg = charts.gaugeChartConfig({ value: -5, name: 'CPU' }, { unit: '%' });
	assert.strictEqual(cfg.chart.type, 'gauge');
	assert.deepStrictEqual(cfg.series[0].data, [0]);
	assert.strictEqual(cfg.series[0].type, 'gauge');
	assert.match(cfg.series[0].dataLabels.formatter(), /-5%.*CPU/);
	assert.strictEqual(cfg.series[0].dataLabels.allowOverlap, true);
	assert.deepStrictEqual(cfg.series[0].dataLabels.style, {}, 'no width, so names are left whole');

	// Long names are cut off to the chart's width: opts.width first, else the renderer's containerWidth()...
	assert.deepStrictEqual(charts.gaugeChartConfig(1, { width: 200, containerWidth: () => 999 }).series[0].dataLabels.style, { width: '184px', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
	const fitted = charts.gaugeChartOption(1, { containerWidth: () => 260 }).series[0].title;
	assert.deepStrictEqual([fitted.width, fitted.overflow], [244, 'truncate']);
	assert.strictEqual(charts.gaugeChartOption(1).series[0].title.width, undefined);
	assert.deepStrictEqual(cfg.yAxis.plotBands.map((b) => [b.from, b.to, b.color]), [
		[0, 100, '#E0E0E0'], [0, 60, '#55BF3B'], [60, 80, '#DDDF0D'], [80, 100, '#DF5353']
	]);
	assert.strictEqual(cfg.yAxis.labels.formatter.call({ value: 2500 }), '2.5k');
	// Scale labels show at most one decimal...
	assert.strictEqual(cfg.yAxis.labels.formatter.call({ value: 15129834.2 }), '15.1M');
	assert.strictEqual(opt.series[0].axisLabel.formatter(15129834.2), '15.1M');
	assert.strictEqual(cfg.exporting.enabled, false);
});

test('gaugeChart falls back to ECharts without the Highcharts gauge series type, and updates with a new value', async () => {
	const H = stubHighcharts();
	const { win, elements } = makeWindow({ parent: { _Highcharts: H } });
	win.echarts = stubECharts();
	elements.a = {};
	const lm = makeLM(win);

	const ec = await lm.charts.gaugeChart('a', 42, { autoResize: false });
	assert.strictEqual(ec.engine, 'echarts');
	ec.update({ value: 50, name: 'Load' });
	assert.deepStrictEqual(ec.chart.calls[1].option.series[0].data, [{ value: 50, name: 'Load' }]);
	await assert.rejects(lm.charts.gaugeChart('a', 1, { engine: 'highcharts' }), (e) => e instanceof lmDefault.LMError && /has no gauge series type/.test(e.message));

	H.seriesTypes.gauge = {};
	const hc = await lm.charts.gaugeChart('a', 42, { autoResize: false });
	assert.strictEqual(hc.engine, 'highcharts');
	assert.deepStrictEqual(hc.chart.config.series[0].data, [42]);
	elements.a.clientWidth = 300;
	hc.update(43);
	assert.strictEqual(hc.chart.updates[0].cfg.series[0].dataLabels.style.width, '284px', 'the container width is read on update');
});

test('ECharts charts let the wheel scroll the page unless the wheelZoom key is held', async () => {
	const { win, elements } = makeWindow();
	win.echarts = stubECharts();
	const listeners = [];
	elements.a = {
		addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
		removeEventListener: (type, fn, capture) => {
			const i = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
			if (i >= 0) listeners.splice(i, 1);
		}
	};
	const lm = makeLM(win);
	const wheel = (init) => {
		const e = Object.assign({ altKey: false, ctrlKey: false, shiftKey: false, stopped: false }, init);
		e.stopPropagation = () => { e.stopped = true; };
		listeners.filter((l) => l.type === 'wheel').forEach((l) => l.fn(e));
		return e.stopped;
	};

	const handle = await lm.charts.timeChart('a', charts.fromGraphData(graphData), { engine: 'echarts', autoResize: false });
	assert.deepStrictEqual(listeners.map((l) => [l.type, l.capture]), [['wheel', true], ['mousewheel', true]]);
	assert.strictEqual(wheel({}), true, 'a plain wheel turn never reaches ECharts');
	assert.strictEqual(wheel({ altKey: true }), false);
	handle.destroy();
	assert.strictEqual(listeners.length, 0);

	await lm.charts.networkChart('a', { nodes: [], links: [] }, { engine: 'echarts', autoResize: false, wheelZoom: 'shift' });
	assert.strictEqual(wheel({ altKey: true }), true);
	assert.strictEqual(wheel({ shiftKey: true }), false);
	await lm.charts.timeChart('a', charts.fromGraphData(graphData), { engine: 'echarts', autoResize: false, wheelZoom: false });
	assert.strictEqual(listeners.length, 2, 'drawing again replaces the previous guard');
	assert.strictEqual(wheel({ altKey: true }), true);
	await lm.charts.timeChart('a', charts.fromGraphData(graphData), { engine: 'echarts', autoResize: false, wheelZoom: true });
	assert.strictEqual(listeners.length, 0);
});

test('highcharts() checks the parent window first, for _Highcharts, _HighCharts and Highcharts', () => {
	const parentH = stubHighcharts();
	const localH = stubHighcharts();
	const both = makeWindow({ parent: { _Highcharts: parentH } });
	both.win._Highcharts = localH;
	assert.strictEqual(makeLM(both.win).charts.highcharts(), parentH);
	assert.strictEqual(makeLM(makeWindow({ parent: { _HighCharts: parentH } }).win).charts.highcharts(), parentH);
	assert.strictEqual(makeLM(makeWindow({ parent: { Highcharts: parentH } }).win).charts.highcharts(), parentH);
	const local = makeWindow();
	local.win._Highcharts = localH;
	assert.strictEqual(makeLM(local.win).charts.highcharts(), localH);
	const global = makeWindow();
	global.win.Highcharts = localH;
	assert.strictEqual(makeLM(global.win).charts.highcharts(), localH);
	const none = makeWindow({ parent: { _Highcharts: { notAChart: true } } });
	assert.strictEqual(makeLM(none.win).charts.highcharts(), null);
});

test('a Highcharts build without a needed series type (such as Highmaps without area) falls back per chart', async () => {
	const H = stubHighcharts();
	H.product = 'Highmaps';
	H.version = '13.0.0';
	delete H.seriesTypes.area;
	const ec = stubECharts();
	const { win, elements } = makeWindow({ parent: { _Highcharts: H } });
	win.echarts = ec;
	elements.a = { textContent: '' };
	const lm = makeLM(win);
	const lines = { series: [{ id: 'a', name: 'A', type: 'line' }], values: [[1700000000000, 1]] };
	const handle = await lm.charts.timeChart('a', lines);
	assert.strictEqual(handle.engine, 'highcharts');
	// The graph fixture has an area line, which this build can't draw...
	assert.strictEqual((await lm.charts.timeChart('a', charts.fromGraphData(graphData))).engine, 'echarts');
	await assert.rejects(lm.charts.timeChart('a', charts.fromGraphData(graphData), { engine: 'highcharts' }),
		(e) => e instanceof lmDefault.LMError && /Highmaps 13\.0\.0 has no area series type/.test(e.message));
	assert.strictEqual((await lm.charts.pieChart('a', [])).engine, 'highcharts');
	assert.strictEqual((await lm.charts.barChart('a', [])).engine, 'highcharts');

	const kept = await lm.charts.timeChart('a', lines);
	assert.throws(() => kept.update(charts.fromGraphData(graphData)), (e) => e instanceof lmDefault.LMError && /no area series type; draw this chart with engine "echarts"/.test(e.message));
	assert.strictEqual(kept.chart.updates.length, 0);

	delete H.seriesTypes;
	assert.strictEqual((await lm.charts.timeChart('a', charts.fromGraphData(graphData))).engine, 'highcharts', 'no registry means no check');
});

test('engine selection uses Highcharts under auto and falls back to ECharts when needed', async () => {
	const H = stubHighcharts();
	const ec = stubECharts();
	const { win, scripts, elements } = makeWindow({ parent: { _Highcharts: H } });
	win.echarts = ec;
	elements.a = { textContent: '' };
	const lm = makeLM(win);

	assert.strictEqual((await lm.charts.timeChart('a', charts.fromGraphData(graphData))).engine, 'highcharts');
	assert.strictEqual(H.charts[0].renderTo, elements.a);
	// No networkgraph module, so auto draws the network with ECharts...
	const net = await lm.charts.networkChart('a', { nodes: [{ id: 'n' }], links: [] });
	assert.strictEqual(net.engine, 'echarts');
	assert.ok(H.charts[0] === undefined, 'the Highcharts chart in the container is destroyed first');
	await assert.rejects(lm.charts.networkChart('a', { nodes: [] }, { engine: 'highcharts' }), (e) => e instanceof lmDefault.LMError && /has no networkgraph series type/.test(e.message));
	H.seriesTypes.networkgraph = {};
	const netChart = net.chart;
	assert.strictEqual((await lm.charts.networkChart('a', { nodes: [] })).engine, 'highcharts');
	assert.ok(netChart.disposed, 'the ECharts chart in the container is disposed first');
	assert.strictEqual(net.chart, null);

	assert.strictEqual((await lm.charts.pieChart('a', [], { engine: 'echarts' })).engine, 'echarts');
	lm.charts.configure({ engine: 'echarts' });
	assert.strictEqual((await lm.charts.barChart('a', [])).engine, 'echarts');
	assert.throws(() => lm.charts.configure({ engine: 'bogus' }), /Unknown chart engine: bogus/);
	await assert.rejects(lm.charts.barChart('a', [], { engine: 'zoom' }), /Unknown chart engine: zoom/);
	assert.strictEqual(scripts.length, 0);

	const bare = makeWindow();
	bare.win.echarts = ec;
	bare.elements.b = { textContent: '' };
	const lm2 = makeLM(bare.win);
	assert.strictEqual((await lm2.charts.timeChart('b', charts.fromGraphData(graphData))).engine, 'echarts');
	await assert.rejects(lm2.charts.timeChart('b', {}, { engine: 'highcharts' }), (e) => e instanceof lmDefault.LMError && /Highcharts is not available/.test(e.message));
});

test('Highcharts renderer merges overrides, updates one-to-one, reflows and destroys', async () => {
	const H = stubHighcharts();
	const { win, elements, observers } = makeWindow({ parent: { _Highcharts: H } });
	elements.chart = { textContent: 'Loading...' };
	const lm = makeLM(win);
	const handle = await lm.charts.timeChart('chart', charts.fromGraphData(graphData), {
		highcharts: { title: { text: 'T' }, legend: { align: 'right' } }, echarts: { title: { text: 'ignored' } }
	});
	const chart = handle.chart;
	assert.strictEqual(handle.engine, 'highcharts');
	assert.strictEqual(elements.chart.textContent, '');
	assert.deepStrictEqual(chart.config.title, { text: 'T' });
	assert.deepStrictEqual(chart.config.legend, { enabled: true, align: 'right' });
	assert.strictEqual(chart.config.series.length, 2);

	assert.strictEqual(handle.update(charts.fromInstanceData(instanceData)), handle);
	assert.strictEqual(handle.chart, chart);
	assert.strictEqual(chart.updates[0].redraw, true);
	assert.strictEqual(chart.updates[0].oneToOne, true);
	assert.strictEqual(chart.updates[0].cfg.series.length, 3);
	assert.deepStrictEqual(chart.updates[0].cfg.title, { text: 'T' });

	observers[0].callback();
	assert.strictEqual(chart.reflowed, 1);
	handle.destroy();
	assert.ok(chart.destroyed);
	assert.ok(observers[0].disconnected);
	assert.strictEqual(handle.chart, null);
	handle.destroy();
	handle.update({});

	const pie = await lm.charts.pieChart(elements.chart, [{ id: 'a', name: 'A', value: 1 }], { donut: true, autoResize: false });
	assert.strictEqual(pie.chart.config.series[0].innerSize, '50%');
	assert.strictEqual(observers.length, 1);
});

/**
 * Gives a stub Highcharts a var(--highcharts-color-N) palette and a Renderer that, like Highcharts 13, defines the
 * given CSS variables in the widget's document only while it exists.
 *
 * @returns {object} counts (rendered, destroyed) and the widget document's body.
 */
function withHighchartsPalette(H, win, vars) {
	const state = { rendered: 0, destroyed: 0, live: 0 };
	H.getOptions = () => ({
		colors: ['var(--highcharts-color-0)', 'var(--highcharts-color-1, #123456)', 'var(--highcharts-color-2)', '00ff00']
	});
	H.Renderer = function () {
		state.rendered++;
		state.live++;
		this.destroy = () => { state.destroyed++; state.live--; };
	};
	const defined = (name) => (state.live ? vars[name] || '' : '');
	// Resolves var(--name[, fallback]) the way the browser would for the probe's computed color...
	const resolve = (value) => {
		const m = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value || '');
		return m ? defined(m[1]) || m[2] || '' : value;
	};
	const body = {
		children: [],
		appendChild(el) { el.parentNode = body; body.children.push(el); },
		removeChild(el) { body.children.splice(body.children.indexOf(el), 1); }
	};
	Object.assign(win.document, { body, createElement: () => ({ style: {}, setAttribute() {} }) });
	win.getComputedStyle = (el) => ({ getPropertyValue: defined, get color() { return resolve(el.style.color); } });
	state.body = body;
	return state;
}

test('palette() reads the portal palette from a hidden Highcharts renderer, once', () => {
	const H = stubHighcharts();
	const { win } = makeWindow({ parent: { _Highcharts: H } });
	const state = withHighchartsPalette(H, win, { '--highcharts-color-0': '#2caffe', '--highcharts-color-2': '#00e272' });
	const lm = makeLM(win);

	// var() fallbacks apply, plain colors are normalized and colors with undefined variables are skipped...
	assert.deepStrictEqual(lm.charts.palette(), ['#2caffe', '#123456', '#00e272', '#00ff00']);
	assert.deepStrictEqual(lm.charts.palette(), ['#2caffe', '#123456', '#00e272', '#00ff00']);
	assert.strictEqual(state.rendered, 1);
	assert.strictEqual(state.destroyed, 1);
	assert.strictEqual(state.body.children.length, 0);

	lm.charts.configure({ colors: ['abcdef', 'red'] });
	assert.deepStrictEqual(lm.charts.palette(), ['#abcdef', 'red']);
	lm.charts.configure({ colors: null });
	assert.strictEqual(lm.charts.palette()[0], '#2caffe');
});

test('palette() retries the portal palette when reading it found nothing', () => {
	const H = stubHighcharts();
	const { win } = makeWindow({ parent: { _Highcharts: H } });
	const onlyVars = () => ({ colors: ['var(--highcharts-color-0)'] });
	withHighchartsPalette(H, win, {});
	H.getOptions = onlyVars;
	const lm = makeLM(win);
	assert.strictEqual(lm.charts.palette()[0], '#2196F3');
	const state = withHighchartsPalette(H, win, { '--highcharts-color-0': '#2caffe' });
	H.getOptions = onlyVars;
	assert.deepStrictEqual(lm.charts.palette(), ['#2caffe']);
	lm.charts.palette();
	assert.strictEqual(state.rendered, 1);
});

test('Highcharts reflow is left to the SDK with autoResize, and live charts are destroyed on pagehide', async () => {
	const H = stubHighcharts();
	const ec = stubECharts();
	const { win, elements } = makeWindow({ parent: { _Highcharts: H } });
	const listeners = {};
	win.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
	win.echarts = ec;
	elements.a = {};
	elements.b = {};
	elements.c = {};
	const lm = makeLM(win);

	const hc = await lm.charts.timeChart('a', charts.fromGraphData(graphData));
	assert.strictEqual(hc.chart.config.chart.reflow, false);
	assert.deepStrictEqual(hc.chart.config.exporting, { enabled: false });
	const fixed = await lm.charts.barChart('b', [], { autoResize: false });
	assert.strictEqual(fixed.chart.config.chart, undefined);
	const ecHandle = await lm.charts.pieChart('c', [], { engine: 'echarts' });
	const hcChart = hc.chart;
	const ecChart = ecHandle.chart;
	assert.strictEqual(listeners.pagehide.length, 1);

	// A page kept in the back/forward cache keeps its charts...
	listeners.pagehide[0]({ persisted: true });
	assert.ok(!hcChart.destroyed);
	listeners.pagehide[0]({ persisted: false });
	assert.ok(hcChart.destroyed);
	assert.ok(ecChart.disposed);
	assert.deepStrictEqual([hc.chart, fixed.chart, ecHandle.chart], [null, null, null]);
	assert.deepStrictEqual(H.charts.filter(Boolean), []);
});

test('palette() falls back to the built-in palette without a readable portal palette', () => {
	const { win } = makeWindow();
	const lm = makeLM(win);
	assert.strictEqual(lm.charts.palette()[0], '#2196F3');

	const H = stubHighcharts();
	H.getOptions = () => { throw new Error('nope'); };
	const lm2 = makeLM(makeWindow({ parent: { _Highcharts: H } }).win);
	assert.strictEqual(lm2.charts.palette()[0], '#2196F3');
});

test('renderers color series without their own color from the palette, with per-call colors taking precedence', async () => {
	const H = stubHighcharts();
	const { win, elements } = makeWindow({ parent: { _Highcharts: H } });
	withHighchartsPalette(H, win, { '--highcharts-color-0': '#FF0000' });
	elements.chart = {};
	const lm = makeLM(win);
	const series = { series: [{ name: 'A' }, { name: 'B', color: '00D6FF' }], values: [[1, 1, 2]] };

	const hc = await lm.charts.timeChart('chart', series, { autoResize: false });
	assert.deepStrictEqual(hc.chart.config.series.map((s) => s.color), ['#FF0000', '#00D6FF']);
	assert.deepStrictEqual(hc.chart.config.colors, ['#FF0000', '#123456', '#00ff00']);

	win.echarts = stubECharts();
	const ec = await lm.charts.timeChart('chart', series, { engine: 'echarts', autoResize: false, colors: ['0000ff'] });
	const option = ec.chart.calls[0].option;
	assert.deepStrictEqual(option.color, ['#0000ff']);
	assert.deepStrictEqual(option.series.map((s) => s.lineStyle.color), ['#0000ff', '#00D6FF']);
});

// ------------------------------------------------------------
// handle.refreshEvery...

const refreshSeries = { series: [{ name: 'A' }], values: [[1, 1]] };

// Lets pending promise callbacks run (setImmediate isn't mocked)...
const flush = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Enables mock setTimeout and draws a Highcharts time chart in a fake window whose document can be hidden.
 *
 * @returns {object} handle, chart, lm, win, elements and the document's listeners.
 */
async function refreshSetup(t) {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const H = stubHighcharts();
	const { win, elements } = makeWindow({ parent: { _Highcharts: H } });
	const listeners = {};
	Object.assign(win.document, {
		hidden: false,
		addEventListener: (type, fn) => { listeners[type] = fn; },
		removeEventListener: (type, fn) => { if (listeners[type] === fn) delete listeners[type]; }
	});
	elements.a = {};
	const lm = makeLM(win);
	const handle = await lm.charts.timeChart('a', refreshSeries, { autoResize: false });
	return { handle, chart: handle.chart, lm, win, elements, listeners };
}

async function advance(t, ms) {
	t.mock.timers.tick(ms);
	await flush();
}

test('refreshEvery loads data every interval and updates the chart, skipping undefined results', async (t) => {
	const { handle, chart } = await refreshSetup(t);
	let calls = 0;
	handle.refreshEvery(1000, () => { calls++; return calls === 2 ? undefined : refreshSeries; });

	// Intervals below 5 seconds are raised to 5 seconds...
	await advance(t, 4999);
	assert.strictEqual(calls, 0);
	await advance(t, 1);
	assert.strictEqual(calls, 1);
	assert.strictEqual(chart.updates.length, 1);
	await advance(t, 5000);
	assert.strictEqual(calls, 2);
	assert.strictEqual(chart.updates.length, 1);
	await advance(t, 5000);
	assert.strictEqual(calls, 3);
	assert.strictEqual(chart.updates.length, 2);
	assert.throws(() => handle.refreshEvery(5000), (e) => e instanceof lmDefault.LMError && /loadData function/.test(e.message));
});

test('refreshEvery defaults to 60 seconds', async (t) => {
	const { handle } = await refreshSetup(t);
	let calls = 0;
	handle.refreshEvery(undefined, () => { calls++; return refreshSeries; });
	await advance(t, 59999);
	assert.strictEqual(calls, 0);
	await advance(t, 1);
	assert.strictEqual(calls, 1);
});

test('refreshEvery never overlaps loads, and refreshNow shares a load in flight', async (t) => {
	const { handle, chart } = await refreshSetup(t);
	let calls = 0;
	let finish;
	const refresh = handle.refreshEvery(5000, () => { calls++; return new Promise((resolve) => { finish = resolve; }); });

	await advance(t, 5000);
	assert.strictEqual(calls, 1);
	const pending = refresh.refreshNow();
	assert.strictEqual(refresh.refreshNow(), pending);
	await advance(t, 20000);
	assert.strictEqual(calls, 1);
	finish(refreshSeries);
	await pending;
	assert.strictEqual(chart.updates.length, 1);
	// The next run is scheduled after the load finishes...
	await advance(t, 4999);
	assert.strictEqual(calls, 1);
	await advance(t, 1);
	assert.strictEqual(calls, 2);
});

test('refreshEvery reports errors and keeps running', async (t) => {
	const { handle, chart } = await refreshSetup(t);
	const errors = [];
	let calls = 0;
	handle.refreshEvery(5000, () => {
		calls++;
		if (calls === 1) throw new Error('boom');
		if (calls === 2) return Promise.reject(new Error('later'));
		return refreshSeries;
	}, { onError: (e) => { errors.push(e.message); throw new Error('handler failed'); } });

	await advance(t, 5000);
	await advance(t, 5000);
	await advance(t, 5000);
	assert.deepStrictEqual(errors, ['boom', 'later']);
	assert.strictEqual(chart.updates.length, 1);

	// Without onError the error is logged, and the timer still continues...
	let quiet = 0;
	handle.refreshEvery(5000, () => { quiet++; throw new Error('logged'); });
	await advance(t, 5000);
	await advance(t, 5000);
	assert.strictEqual(quiet, 2);
});

test('refreshEvery pauses while the page is hidden and catches up when it is visible again', async (t) => {
	const { handle, win, listeners } = await refreshSetup(t);
	let calls = 0;
	handle.refreshEvery(5000, () => { calls++; return refreshSeries; });
	win.document.hidden = true;
	await advance(t, 15000);
	assert.strictEqual(calls, 0);

	win.document.hidden = false;
	listeners.visibilitychange();
	await flush();
	assert.strictEqual(calls, 1);
	// Becoming visible again without an overdue run doesn't load...
	listeners.visibilitychange();
	await flush();
	assert.strictEqual(calls, 1);
	await advance(t, 5000);
	assert.strictEqual(calls, 2);
});

test('refreshEvery stops with stop(), a replacement timer, destroy() and a redraw, and ignores late loads', async (t) => {
	const { handle, chart, lm, elements, listeners } = await refreshSetup(t);
	let first = 0;
	const refresh = handle.refreshEvery(5000, () => { first++; return refreshSeries; });
	refresh.stop();
	refresh.stop();
	assert.strictEqual(listeners.visibilitychange, undefined);
	await advance(t, 10000);
	assert.strictEqual(first, 0);
	assert.strictEqual(await refresh.refreshNow(), undefined);
	assert.strictEqual(first, 0);

	// A new refreshEvery replaces the previous timer...
	let replaced = 0;
	let second = 0;
	handle.refreshEvery(5000, () => { replaced++; return refreshSeries; });
	handle.refreshEvery(5000, () => { second++; return refreshSeries; });
	await advance(t, 5000);
	assert.deepStrictEqual([replaced, second], [0, 1]);

	// A load that finishes after stop() is ignored...
	let finish;
	let lateCalls = 0;
	const late = handle.refreshEvery(5000, () => { lateCalls++; return new Promise((resolve) => { finish = resolve; }); });
	const pending = late.refreshNow();
	await flush();
	late.stop();
	finish(refreshSeries);
	await pending;
	assert.strictEqual(lateCalls, 1);
	assert.strictEqual(chart.updates.length, 1);
	// A refresh stopped before its load starts never calls loadData...
	let skipped = 0;
	const early = handle.refreshEvery(5000, () => { skipped++; return refreshSeries; });
	const started = early.refreshNow();
	early.stop();
	await started;
	assert.strictEqual(skipped, 0);

	// destroy() stops the timer...
	let destroyed = 0;
	handle.refreshEvery(5000, () => { destroyed++; return refreshSeries; });
	handle.destroy();
	await advance(t, 10000);
	assert.strictEqual(destroyed, 0);
	assert.strictEqual(listeners.visibilitychange, undefined);
	assert.strictEqual(await handle.refreshEvery(5000, () => refreshSeries).refreshNow(), undefined);

	// Drawing a new chart into the same container destroys the old handle and its timer...
	const next = await lm.charts.timeChart(elements.a, refreshSeries, { autoResize: false });
	let redrawn = 0;
	next.refreshEvery(5000, () => { redrawn++; return refreshSeries; });
	await lm.charts.timeChart(elements.a, refreshSeries, { autoResize: false });
	await advance(t, 10000);
	assert.strictEqual(redrawn, 0);
	assert.strictEqual(next.chart, null);
});
