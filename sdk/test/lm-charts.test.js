'use strict';

// Unit tests for lm-charts.js. Run with: node --test sdk/test
// Fixtures follow LogicMonitor's documented response shapes; replace them with sanitized dumps from
// examples/chart-engine-probe.html when available.
const test = require('node:test');
const assert = require('node:assert');
const lmDefault = require('../lm-sdk.js');
const charts = require('../lm-charts.js');
const graphData = require('./fixtures/graph-data.json');
const instanceData = require('./fixtures/instance-data.json');
const widgetData = require('./fixtures/widget-data.json');

const FAKE_LICENSE = 'ZCB-test12345: SDK for *.logicmonitor.com; upgrades until: 2026-12-12';
const FAKE_KEY_RAW = 'abc123"+ "def456"+ \n"7890ff';

/**
 * Builds a fake widget window whose parent holds LMGlobalData, and whose document records injected scripts.
 *
 * @param {object} [opts] - globalData (LMGlobalData), onScript (script element => void, called after append).
 * @returns {{win: object, scripts: Array, elements: object}} Fake window and recorded scripts.
 */
function makeWindow(opts) {
	const o = opts || {};
	const scripts = [];
	const elements = {};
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
			LMGlobalData: o.globalData === undefined ? { ZoomChartInfo: { ZoomChartsLicense: FAKE_LICENSE, ZoomChartsLicenseKey: FAKE_KEY_RAW } } : o.globalData,
			document: { querySelectorAll: () => o.parentScripts || [] }
		}
	};
	return { win, scripts, elements };
}

/**
 * Creates a stub ZoomCharts namespace whose chart classes record their settings.
 *
 * @returns {object} Namespace with TimeChart, PieChart, FacetChart, NetChart and a created list.
 */
function stubZoomCharts() {
	const created = [];
	function make(type) {
		return function Chart(settings) {
			this.type = type;
			this.settings = settings;
			this.removed = false;
			this.remove = () => { this.removed = true; };
			this.updateSize = () => this;
			created.push(this);
		};
	}
	return { TimeChart: make('TimeChart'), PieChart: make('PieChart'), FacetChart: make('FacetChart'), NetChart: make('NetChart'), PackageInfo: { Version: '1.21.23' }, created };
}

function makeLM(win) {
	const warnings = [];
	const lm = lmDefault.create({ window: win, logLevel: 'warn' });
	lm.logger.addTransport((entry) => { if (entry.level === 'warn') warnings.push(entry.msg); });
	lm.charts.configure({ window: win });
	return { lm, warnings };
}

test('lm.charts is installed on the default instance and on lm.create() instances', () => {
	assert.ok(lmDefault.charts);
	const other = lmDefault.create({ logLevel: 'silent' });
	assert.ok(other.charts);
	assert.notStrictEqual(other.charts, lmDefault.charts);
	assert.ok(other.create({ logLevel: 'silent' }).charts);
});

test('cleanZoomChartsKey removes leftover string concatenation and whitespace', () => {
	assert.strictEqual(charts.cleanZoomChartsKey(FAKE_KEY_RAW), 'abc123def4567890ff');
	assert.strictEqual(charts.cleanZoomChartsKey(' abc '), 'abc');
	assert.strictEqual(charts.cleanZoomChartsKey(null), '');
});

test('parseZoomChartsLicense reads type, date, domain and expiry', () => {
	const before = charts.parseZoomChartsLicense(FAKE_LICENSE, new Date('2026-12-01T00:00:00Z'));
	assert.deepStrictEqual(before, { id: 'ZCB-test12345', type: 'B', date: '2026-12-12', domain: 'logicmonitor.com', expired: false, buildCutoff: null });
	assert.strictEqual(charts.parseZoomChartsLicense(FAKE_LICENSE, new Date('2026-12-18T00:00:00Z')).expired, true);
	const f = charts.parseZoomChartsLicense('ZCF-x: SDK; upgrades until: 2026-01-01', new Date('2027-01-01T00:00:00Z'));
	assert.strictEqual(f.expired, false);
	assert.strictEqual(f.buildCutoff, '2026-01-01');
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
	assert.strictEqual(n.series[0].avg, 150);
	assert.strictEqual(n.series[0].last, 150);
	// Stats are computed when LogicMonitor reports NaN...
	assert.deepStrictEqual([n.series[1].min, n.series[1].max, n.series[1].avg], [10, 40, 80 / 3]);
	assert.strictEqual(charts.fromGraphData(graphData, { includeHidden: true }).series.length, 3);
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

test('timeChartSettings maps series to value indexes, colors, fills and stacks', () => {
	const n = charts.fromGraphData(graphData);
	n.series[1].type = 'stack';
	const s = charts.timeChartSettings(n, { height: 250 });
	assert.deepStrictEqual(s.data.preloaded, { values: n.values, unit: 's', from: n.from, to: n.to + 1, dataLimitFrom: n.from, dataLimitTo: n.to + 1 });
	assert.deepStrictEqual(s.series[0].data, { index: 1, aggregation: 'avg' });
	assert.strictEqual(s.series[0].style.lineColor, '#2196F3');
	assert.strictEqual(s.series[0].style.fillColor, 'rgba(33,150,243,0.35)');
	assert.strictEqual(s.series[1].stack, 'stack');
	assert.deepStrictEqual(s.area, { height: 250 });
	assert.strictEqual(s.valueAxis.primary.title, 'bps');
	const columns = charts.timeChartSettings(n, { type: 'columns' });
	assert.deepStrictEqual(columns.series[0].style, { fillColor: '#2196F3' });
});

test('pie, facet and net settings use ZoomCharts preloaded data shapes', () => {
	const pie = charts.pieChartSettings(charts.fromWidgetData(widgetData.pieChart));
	assert.deepStrictEqual(pie.data.preloaded.subvalues[0], { id: 'Critical', name: 'Critical', value: 3, style: { expandable: false, fillColor: '#DA331A' } });
	const facet = charts.facetChartSettings([{ id: 'a', name: 'A', value: 1 }], { name: 'Avg', color: '#111111' });
	assert.deepStrictEqual(facet.data.preloaded.subvalues, [{ id: 'a', name: 'A', value: 1 }]);
	assert.deepStrictEqual(facet.series[0], { id: 'series0', type: 'columns', name: 'Avg', data: { field: 'value' }, style: { fillColor: '#111111' } });
	const net = lmDefault.charts.netChartSettings({
		nodes: [{ id: 1, name: 'core', status: 'critical' }, { id: 2, label: 'edge', color: '#abcdef' }, { id: 3 }],
		links: [{ from: 1, to: 2, label: 'uplink' }]
	});
	assert.deepStrictEqual(net.data.preloaded.nodes.map((x) => [x.id, x.style.label, x.style.fillColor]), [['1', 'core', '#DA331A'], ['2', 'edge', '#abcdef'], ['3', '3', '#9E9E9E']]);
	assert.deepStrictEqual(net.data.preloaded.links, [{ id: '1-2', from: '1', to: '2', style: { label: 'uplink' } }]);
});

test('loadZoomCharts applies the cleaned license, loads once and shares concurrent calls', async () => {
	const zc = stubZoomCharts();
	const { win, scripts } = makeWindow({ onScript: (el, w) => { w.ZoomCharts = zc; el.onload(); } });
	const { lm } = makeLM(win);
	const results = await Promise.all([lm.charts.loadZoomCharts(), lm.charts.loadZoomCharts()]);
	assert.strictEqual(results[0], zc);
	assert.strictEqual(results[1], zc);
	assert.strictEqual(scripts.length, 1);
	assert.strictEqual(scripts[0].src, charts.PINNED_ZOOMCHARTS_URL);
	assert.strictEqual(win.ZoomChartsLicense, FAKE_LICENSE);
	assert.strictEqual(win.ZoomChartsLicenseKey, 'abc123def4567890ff');
	assert.strictEqual(await lm.charts.loadZoomCharts(), zc);
	assert.strictEqual(scripts.length, 1);
});

test('loadZoomCharts tries the given source first and falls back to the pinned build', async () => {
	const zc = stubZoomCharts();
	const { win, scripts } = makeWindow({
		onScript: (el, w) => {
			if (/blocked/.test(el.src)) return el.onerror();
			w.ZoomCharts = zc;
			el.onload();
		}
	});
	const { lm } = makeLM(win);
	assert.strictEqual(await lm.charts.loadZoomCharts({ src: 'https://example.com/blocked/zoomcharts.js' }), zc);
	assert.deepStrictEqual(scripts.map((s) => s.src), ['https://example.com/blocked/zoomcharts.js', charts.PINNED_ZOOMCHARTS_URL]);
});

test('loadZoomCharts uses the portal page\'s ZoomCharts URL before the pinned build', async () => {
	const zc = stubZoomCharts();
	const { win, scripts } = makeWindow({
		parentScripts: [{ src: 'https://acme.logicmonitor.com/santaba/js/app.js' }, { src: 'https://acme.logicmonitor.com/santaba/lib/zoomcharts.js?v=1' }],
		onScript: (el, w) => { w.ZoomCharts = zc; el.onload(); }
	});
	const { lm } = makeLM(win);
	await lm.charts.loadZoomCharts();
	assert.strictEqual(scripts[0].src, 'https://acme.logicmonitor.com/santaba/lib/zoomcharts.js?v=1');
});

test('loadZoomCharts throws an LMError when every source fails, and can retry', async () => {
	let fail = true;
	const zc = stubZoomCharts();
	const { win, scripts } = makeWindow({ onScript: (el, w) => { if (fail) return el.onerror(); w.ZoomCharts = zc; el.onload(); } });
	const { lm } = makeLM(win);
	await assert.rejects(lm.charts.loadZoomCharts(), (e) => e instanceof lmDefault.LMError && /Could not load ZoomCharts/.test(e.message));
	fail = false;
	assert.strictEqual(await lm.charts.loadZoomCharts(), zc);
	assert.strictEqual(scripts.length, 2);
});

test('missing or expired licenses warn once', async () => {
	const zc = stubZoomCharts();
	const missing = makeWindow({ globalData: {} });
	missing.win.ZoomCharts = zc;
	const a = makeLM(missing.win);
	await a.lm.charts.loadZoomCharts();
	await a.lm.charts.loadZoomCharts();
	assert.strictEqual(a.warnings.filter((w) => /license not found/.test(w)).length, 1);
	assert.strictEqual(missing.win.ZoomChartsLicense, undefined);
	assert.strictEqual(a.lm.charts.zoomChartsLicense(), null);

	const expired = makeWindow({ globalData: { ZoomChartInfo: { ZoomChartsLicense: 'ZCB-old: SDK for *.logicmonitor.com; upgrades until: 2000-01-01', ZoomChartsLicenseKey: 'ab' } } });
	expired.win.ZoomCharts = zc;
	const b = makeLM(expired.win);
	await b.lm.charts.loadZoomCharts();
	await b.lm.charts.loadZoomCharts();
	assert.strictEqual(b.warnings.filter((w) => /ended on 2000-01-01/.test(w)).length, 1);
	const info = b.lm.charts.zoomChartsLicense();
	assert.strictEqual(info.expired, true);
	assert.strictEqual(info.coversHost, true);
	assert.strictEqual(info.keyLength, 2);
});

test('renderers create charts in the container, merge overrides, update and destroy', async () => {
	const zc = stubZoomCharts();
	const { win, elements } = makeWindow();
	win.ZoomCharts = zc;
	elements.chart = { textContent: 'Loading...' };
	const { lm } = makeLM(win);
	const handle = await lm.charts.timeChart('chart', charts.fromGraphData(graphData), { zoomcharts: { legend: { enabled: false }, title: { text: 'T' } } });
	const first = handle.chart;
	assert.strictEqual(first.type, 'TimeChart');
	assert.strictEqual(first.settings.container, elements.chart);
	assert.strictEqual(elements.chart.textContent, '');
	assert.deepStrictEqual(first.settings.legend, { enabled: false });
	assert.deepStrictEqual(first.settings.title, { text: 'T' });
	assert.strictEqual(first.settings.series.length, 2);

	handle.update(charts.fromInstanceData(instanceData));
	assert.ok(first.removed);
	assert.notStrictEqual(handle.chart, first);
	assert.strictEqual(handle.chart.settings.series.length, 3);
	const second = handle.chart;
	handle.destroy();
	assert.ok(second.removed);
	assert.strictEqual(handle.chart, null);

	assert.strictEqual((await lm.charts.pieChart(elements.chart, [{ id: 'a', name: 'A', value: 1 }])).chart.type, 'PieChart');
	assert.strictEqual((await lm.charts.facetChart(elements.chart, [{ id: 'a', name: 'A', value: 1 }])).chart.type, 'FacetChart');
	const net = await lm.charts.netChart(elements.chart, { nodes: [{ id: 'n', status: 'warning' }], links: [] });
	assert.strictEqual(net.chart.settings.data.preloaded.nodes[0].style.fillColor, '#F5CA1E');
	await assert.rejects(lm.charts.timeChart('nope', {}), /Chart container not found: nope/);

	// A chart ZoomCharts blocked (license overlay) throws from remove(); update and destroy must still work...
	const blocked = await lm.charts.pieChart(elements.chart, []);
	blocked.chart.remove = () => { throw new TypeError("Cannot read properties of null (reading 'momentLocale')"); };
	assert.strictEqual(blocked.update([{ id: 'b', name: 'B', value: 2 }]).chart.type, 'PieChart');
	blocked.chart.remove = () => { throw new TypeError('boom'); };
	blocked.destroy();
	assert.strictEqual(blocked.chart, null);
});
