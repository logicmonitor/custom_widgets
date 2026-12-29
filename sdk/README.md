# LogicMonitor Custom Widget SDK

A JavaScript library that helps simplify development of custom LogicMonitor dashboard widgets.

Writing a custom widget usually involves the same plumbing each time: authenticating to the REST API, paging through large result sets, retrying rate-limited requests, massaging the data, finding the widget's own elements on the dashboard page, and visualizing the data. The SDK handles that hard work for you.

- It handles authentication to the LogicMonitor API with your own session, a bearer token or LMv1 credentials.
- It offers one-line helpers and a chainable query builder for common GET requests such as devices, alerts, datasource instances, and graph data.
- It includes helpers for the dashboard page itself, such as getting the dashboard ID, and styling/resizing.
- Logging errors to the browser console and optionally to LM Logs.

In addition, the SDK includes a powerful Charts component that makes visualizing your data as easy as possible.

## Contents

- [Getting started](#getting-started)
  - [Installation](#installation)
  - [Build your first widget](#quick-start)
  - [Choose how to fetch data](#choose-how-to-fetch-data)
  - [Turn a resource list into a chart](#turn-a-resource-list-into-a-chart)
  - [Complete widget examples](#examples)
  - [Authentication](#authentication)
  - [Widget markup notes](#widget-markup-notes)
- [API reference](#api-reference)
  - [Read-only and write-capable functions](#read-only-and-write-capable-functions)
  - [Configuration](#configuration)
  - [Authentication functions](#authentication-functions)
  - [Client](#client)
  - [Errors](#errors)
  - [Query builder](#query-builder)
  - [Shortcuts](#shortcuts)
  - [Context helpers](#context-helpers)
  - [Logging](#logging)
  - [Utilities](#utilities)
  - [Charts add-on](#charts-add-on) · [Adapters](#adapters) · [Renderers](#renderers) · [Refreshing charts](#refreshing-charts)
- [Troubleshooting](#troubleshooting)

## Getting started

### Installation

In your LogicMonitor portal, **Allow Scripts in Dashboard Text Widgets** must be enabled under **Settings > Security**. Add a **Text** widget to a dashboard and open **Code View** (the `< >` button in the editor toolbar). Paste the complete example below into that view, then save the widget. The example already includes the SDK script.

### Quick start

This widget counts resources in a normal state using the permissions of your signed-in LogicMonitor session. The API calls these resources *devices*, so the SDK uses names such as `getDevices()`.

```html
<!-- Leave placeholder text so the widget editor keeps the element when you save. -->
<div id="summary">Loading resources...</div>

<!-- Load the core SDK. It exposes the global lm object. -->
<script src="https://cdn.jsdelivr.net/gh/logicmonitor/custom_widgets@main/sdk/lm-sdk.js"></script>
<script>
	// Wait until the widget's HTML is ready to use...
	lm.context.onReady(async function () {
		// Find the element that will show the result or any error...
		var summary = document.getElementById("summary");
		// Give this widget a recognizable prefix in the browser console...
		lm.configure({ widgetName: "Resource Summary" });

		try {
			// Fetch matching resources across pages. The count only needs their IDs...
			var devices = await lm.getDevices({ filter: { hostStatus: "normal" }, fields: "id" });
			// Show the result in the widget...
			summary.textContent = devices.length + " resources are normal.";
		} catch (error) {
			// Replace the loading message if the request fails...
			summary.textContent = "Could not load resources: " + error.message;
			// Send the full error to the browser console for debugging...
			lm.error(error);
		}
	});
</script>
```

Once the widget loads, change the filter from `"normal"` to `"dead"` and update the message to count resources in that state. To see names instead of a count, request `fields: "id,displayName"` and use each returned item's `displayName`. See [Authentication](#authentication) if you need to supply API credentials.

### Choose how to fetch data

Start with a shortcut when the SDK has one for your resource. Switch to the query builder when you want to assemble conditions in code, or use the client when you already know the REST endpoint.

| If you want to… | Start with… | What comes back |
| --- | --- | --- |
| Find resources or alerts with simple filters | [Shortcuts](#shortcuts), such as `lm.getDevices(opts)` | An array of matching items. |
| Look up one resource by ID | A [by-ID shortcut](#shortcuts), such as `lm.getDevice(id)` | A single item. |
| Build a query from widget controls | [Query builder](#query-builder), such as `lm.query("devices").addQuery("hostStatus", "normal").getItems()` | With `getItems()`, an array of matching items. |
| Read a REST endpoint directly | [Client](#client), using `lm.get(path, query)` for one request or `lm.getAll(path, options)` for a paginated list | With `get()`, the API response. With `getAll()`, an object containing `items` and `total`. |

List shortcuts fetch across pages. Use `fields` to request only the data the widget displays, and `maxItems` when you only need a limited list. In a count like the one above, setting a limit would cap the count too.

### Turn a resource list into a chart

Try this in a second Text widget. It fetches resource status, counts resources in each state, and draws one bar per state. Loading the add-on after the core SDK makes `lm.charts` available. The renderer selects Highcharts or loads ECharts automatically.

```html
<!-- Give the chart a height and keep placeholder text until it is drawn. -->
<div id="statusChart" style="height: 240px;">Loading resources...</div>

<!-- Load the core SDK first, then add the chart adapters and renderers. -->
<script src="https://cdn.jsdelivr.net/gh/logicmonitor/custom_widgets@main/sdk/lm-sdk.js"></script>
<script src="https://cdn.jsdelivr.net/gh/logicmonitor/custom_widgets@main/sdk/lm-charts.js"></script>
<script>
	// Wait for the chart container before fetching or drawing...
	lm.context.onReady(async function () {
		// Keep a reference so the widget can show empty results or errors...
		var container = document.getElementById("statusChart");

		try {
			// Fetch the status field for every resource the session can see...
			var devices = await lm.getDevices({ fields: "hostStatus" });
			// Use one tally per resource status...
			var counts = Object.create(null);
			devices.forEach(function (device) {
				// Group resources without a status under Unknown...
				var status = device.hostStatus || "Unknown";
				// Add one resource to this status group...
				counts[status] = (counts[status] || 0) + 1;
			});

			// Convert the tallies to items with a label and numeric value...
			var items = Object.keys(counts).map(function (status) {
				return { name: status, value: counts[status] };
			});
			// Adapt the items to chart categories and sort by count...
			var categories = lm.charts.toCategories(items);
			if (!categories.length) {
				// Show a message when the API returns no resources...
				container.textContent = "No resources found.";
				return;
			}

			// Draw a horizontal bar for each resource status...
			await lm.charts.barChart(container, categories, { name: "Resources", horizontal: true });
		} catch (error) {
			// Show the failure in the widget and log the details...
			container.textContent = "Could not draw the chart: " + error.message;
			lm.error(error);
		}
	});
</script>
```

![Image](https://raw.githubusercontent.com/logicmonitor/custom_widgets/main/Sample%20Dashboards/Screenshots/Basic_SDK_Chart_Example.png?raw=true)

For time series, fetch a graph with `lm.getGraphData()`, adapt it with `lm.charts.fromGraphData()`, and pass the result to `lm.charts.timeChart()`. The [Adapters](#adapters) reference shows how to use the same response for several chart types. [Refreshing charts](#refreshing-charts) explains how to reuse a chart as fresh data arrives.

### Examples

Paste any of these complete examples into a Text widget's **Code View**:

| Example | What it demonstrates |
| --- | --- |
| [Device list](examples/device-list-widget.html) | Find resources with active alerts using the query builder and `lm.getAlerts()`. |
| [Device list with severity](examples/device-list-widget2.html) | Build a table with severity icons, system information, and links to alert details. |
| [Instance browser](examples/instance-browser-widget.html) | List DataSources for a resource, then list instances for a DataSource. |
| [Simple graph widget](examples/simple-graph-widget.html) | Choose a resource, DataSource, instance, and graph, then display it as a single time chart. |
| [Graph widgets](examples/graph-widget.html) | Expands upon the Simple Graph Widget example to render the data several ways and auto-refresh the charts every minute. |
| [Dashboard header](../src/Dashboard_Header_Widget.html) | Restyle a Text widget as a section header using dashboard context helpers. |

You can also download and import the [Widget SDK Examples dashboard](../Sample%20Dashboards/Widget_SDK_Examples.json) from the Dashboards area of your portal.

### Authentication

The SDK supports multiple forms of LogicMonitor's API authentication to allow for different scenarios. These are chosen in the following order:

1. **Bearer token** - `lm.configure({ bearerToken })`
2. **LMv1** - `lm.configure({ accessId, accessKey })` (HMAC-SHA256, signature is base64 of the hex digest)
3. **Integrated session** (default) - API calls will use the current user's permissions. Requires no configuration inside the portal.

To supply credentials without putting them in the script, add hidden elements to the widget's HTML containing the widget tokens (`##apiBearerToken##`, `##apiID##`, `##apiKey##`). The SDK's `lm.auth.fromTokens()` function reads those elements (`apiBearerTokenToken`, `apiIDToken`, `apiKeyToken` by default) and ignores any token that LogicMonitor left unresolved, so the widget falls back to integrated authentication when no credentials were provided. If needed, you can call `lm.auth.mode()` to return which method the widget is using (`'bearer'`, `'lmv1'` or `'session'`).

Example:
```html
<!-- The dashboard token name (apiBearerToken) within the double hashtags below will be replaced by its actual value when LogicMonitor renders the widget... -->
<div id="apiBearerTokenToken" style="display:none">##apiBearerToken##</div>

<script>
	// Tell the SDK to capture the bearer token from the hidden HTML element...
	lm.auth.fromTokens();
</script>
```

### Widget markup notes

- **Wait for the widget with `lm.context.onReady`.** In testing, a LogicMonitor Text widget can run its scripts before the widget's own elements exist, so a script that looks up elements immediately may find nothing. Run your code inside `lm.context.onReady(function () { ... })`, which waits until the document has loaded.
- **Do not leave elements empty.** LogicMonitor's widget editor strips empty elements, such as an empty `<ul></ul>` or `<div></div>`, when the widget is saved, and `document.getElementById` then returns `null`. Give placeholder containers some content (for example `<div id="list">Loading...</div>` or `&nbsp;`) and have the script replace it.
- **Style the right document.** Your widget runs inside an iframe. Use `lm.context.injectStyle` for content the widget renders and `lm.context.injectParentStyle` for the widget card on the dashboard. See [Troubleshooting](#troubleshooting).

## API reference

Conventions used below:

- Functions marked **async** return a promise; use `await` or `.then()`.
- API failures throw an [`LMError`](#errors). Aborting with an `AbortSignal` throws a standard `AbortError` instead.
- "Epoch seconds" are Unix timestamps in seconds, which is what LogicMonitor's API uses.
- Examples assume they run inside an `async` function (such as the one passed to `lm.context.onReady`), and some reuse variables from earlier examples in the same section (for example `dds`, `instance` and `now`).
- LogicMonitor's interface calls devices "resources", but the API and the SDK's function and field names still say "device" (`lm.getDevices`, `displayName`). This guide says "resource" in prose and "device" in names.
- Functions marked **Read only** send only `GET` requests (or no request at all) and never create, change or delete anything in your LogicMonitor portal. See [Read-only and write-capable functions](#read-only-and-write-capable-functions).

### Read-only and write-capable functions

The SDK is built around `GET` operations, so nearly everything is read only. Only two things can send anything other than a `GET`:

| Function | Behavior |
| --- | --- |
| `lm.client.request(opts)` | **Write capable.** Sends the `verb` you give it: `POST`, `PUT` and `PATCH` can change portal data (with whatever permissions your credentials have). It is read only when `verb` is `GET` (the default). **`DELETE` is not supported:** the SDK rejects it with an `LMError` before sending anything, and there is no setting to enable it. |
| LM Logs forwarding / `lm.logger.flush()` | **Writes log entries.** When `logs.enabled` is set, queued log messages are `POST`ed to LM Logs. This adds log data but does not change any portal configuration. It is off by default. |

Everything else is read only as far as your portal is concerned:

- **Only `GET` requests:** `lm.get`, `lm.getAll`, the query builder's methods that run the query, every shortcut, the datasource and data helpers, and `lm.auth.getCsrfToken`.
- **No request at all:** the query builder's other methods, `lm.getProperty`, `lm.getStatusColor`, `lm.auth.mode`, `lm.auth.signLMv1`, `lm.auth.fromTokens`, the logging level functions, `lm.configure` (which only changes the SDK's own settings) and everything in [Utilities](#utilities).
- **Context helpers:** they only read the page, except a few that change cookies, styles or the iframe size in the browser. Nothing is sent to LogicMonitor. See [Context helpers](#context-helpers).
- **Logging:** messages go to the browser console and any destinations you add. They reach LM Logs only if forwarding is enabled.

> [!TIP]
> To be certain a widget can never change portal data, use an API token whose role only has view permissions, and avoid calling `lm.client.request` with a non-`GET` verb.

### Configuration

_Settings that control how the SDK authenticates, connects to the API, retries failed requests and logs. Every setting has a default, so most widgets only need `lm.configure()` to supply credentials or a widget name._

#### Properties

| Property | Description |
| --- | --- |
| `lm.version` | Returns the SDK version string, for example `"1.0.0"`. |
| `lm.LMError` | The error class thrown by the SDK. See [Errors](#errors). |

#### Configuration Functions
<details>
<summary><strong><code>lm.configure(options)</code></strong></summary>

Updates the SDK configuration and returns `lm`, so calls can be chained. Unknown keys are ignored, and values that are still an unresolved placeholder, such as `##apiKey##`, are treated as not set. (LogicMonitor only fills in widget tokens inside the widget's HTML, so the SDK cannot see them in a script file. Use `lm.auth.fromTokens()` to read them from hidden elements instead.)

| Option | Default | Description |
| --- | --- | --- |
| `bearerToken` | `''` | LogicMonitor API bearer token. Highest priority auth. |
| `accessId`, `accessKey` | `''` | LMv1 API token ID and key. Both are required to use LMv1. |
| `apiVersion` | `'3'` | Sent as the `X-Version` header. |
| `restBase` | `'/santaba/rest'` | Base path for API calls. |
| `widgetName` | `'widget'` | Prefix for console messages (`[widgetName] message`) and the `widget` field in LM Logs. |
| `logLevel` | `'info'` | `debug`, `info`, `warn`, `error` or `silent`. Same as `lm.setLevel()`. |
| `retry` | `{ max: 2, baseMs: 500 }` | Retry count and the initial backoff in milliseconds (doubles each attempt). |
| `csrfTtlMs` | `300000` | How long a session CSRF token is cached. |
| `logs` | see [Logging](#logging) | LM Logs forwarding settings. Merged into the existing values. |
| `fetch` | `window.fetch` | Replacement `fetch`, mainly for tests. |
| `window` | the real window | Replacement window object, mainly for tests of the `lm.context` helpers. |

```js
// Name this widget in logs, enable debug messages, and allow up to four retries...
lm.configure({ widgetName: "Capacity Widget", logLevel: "debug", retry: { max: 4 } });
```

</details>

<details>
<summary><strong><code>lm.create(config)</code></strong></summary>

Creates a new, independent SDK instance with its own configuration, token cache, logger and queues. Use it when one page needs to talk to the API with different credentials, or when you want logging settings that do not affect other scripts. The global `lm` is itself a default instance.

```js
// Create a separate SDK instance with its own credentials and log name...
var other = lm.create({ bearerToken: "...", widgetName: "Other" });
// Fetch at most ten alerts using that instance...
var alerts = await other.getAlerts({ maxItems: 10 });
```

</details>

### Authentication functions

_Functions for supplying credentials and checking which authentication method is in use. See [Authentication](#authentication) above for how the methods are chosen._

<details>
<summary><strong><code>lm.auth.fromTokens(elementIds)</code></strong></summary>

Reads credentials from hidden widget token elements, applies them with `lm.configure()`, and returns the resulting auth mode. Elements are looked up with `lm.context.getToken`, so unresolved `##token##` placeholders are ignored and the integrated session is used when no credentials were supplied.

`elementIds` is optional. Each key is the id of a hidden element holding the token:

| Key | Default element id |
| --- | --- |
| `bearerToken` | `apiBearerTokenToken` |
| `accessId` | `apiIDToken` |
| `accessKey` | `apiKeyToken` |

```html
<div id="apiBearerTokenToken" style="display:none">##apiBearerToken##</div>
<script>
	lm.auth.fromTokens();                                   // default element ids
	lm.auth.fromTokens({ bearerToken: "myTokenElement" });  // custom element id (not shown in this example)
</script>
```

</details>

<details>
<summary><strong><code>lm.auth.getCsrfToken(forceRefresh)</code> (async)</strong></summary>

Returns the CSRF token used by session auth. The token is cached (see `csrfTtlMs`), and concurrent callers share one request. Pass `true` to bypass the cache. You rarely need this directly because `lm.client.request` calls it for you and refreshes once automatically on a 401 or 403.

```js
// Get the CSRF token, using the cached token when available...
var token = await lm.auth.getCsrfToken();
// Bypass the cache to fetch a fresh token...
var fresh = await lm.auth.getCsrfToken(true);
```

</details>

<details>
<summary><strong><code>lm.auth.mode()</code></strong></summary>

Returns the active auth mode: `'bearer'`, `'lmv1'` or `'session'`.

```js
// Configure the access ID and key used to sign LMv1 requests...
lm.configure({ accessId: "id", accessKey: "key" });
lm.auth.mode();   // "lmv1"
```

</details>

<details>
<summary><strong><code>lm.auth.signLMv1(verb, resourcePath, body, epoch)</code> (async)</strong></summary>

Returns an LMv1 `Authorization` header value. The signature is the base64 encoding of the hex-encoded HMAC-SHA256 of `verb + epoch + body + resourcePath`. The body is included only for `POST`, `PUT` and `PATCH`. `resourcePath` is the path without the base and query string (for example `/device/devices`). `epoch` is in milliseconds and defaults to now.

```js
// Configure the credentials used to sign the request...
lm.configure({ accessId: "id", accessKey: "key" });
// Sign a GET request for this API path to build the authorization header...
var header = await lm.auth.signLMv1("GET", "/device/devices");
// "LMv1 id:<signature>:<epoch>"
```

</details>

### Client

_`lm.client.request` is the low-level function that every other call to the LogicMonitor API goes through. It adds authentication, retries rate-limited and temporarily failing requests, and returns the parsed JSON._

> [!TIP]
> For common GET requests, it's recommended to use one of the many [shortcuts](#shortcuts), `lm.get`, `lm.getAll`, and/or the [Query Builder](#query-builder) since they're easier to use than `lm.client.request`.

<details>
<summary><strong><code>lm.client.request(opts)</code> (async)</strong></summary>

The generalized request function that everything else is built on. Returns the parsed JSON response, or `{}` for a 204 or empty body.

**Write capable:** read only when `verb` is `GET` (the default); `POST`, `PUT` and `PATCH` can change portal data. **`DELETE` is not supported:** the SDK rejects it with an `LMError` before sending anything, and there is no setting to enable it.

| Option | Description |
| --- | --- |
| `path` | Required. Resource path such as `/device/devices`. A leading `/` is added if missing. |
| `verb` | `GET` (default), `POST`, `PUT` or `PATCH`. `DELETE` is not supported and throws an `LMError`. |
| `query` | Query string (with or without `?`) or an object. Empty, `null` and `undefined` values are skipped; values are URL-encoded. |
| `body` | JSON body for `POST`, `PUT` and `PATCH`. Objects are stringified. |
| `version` | API version override for this call. |
| `signal` | An `AbortSignal` to cancel the request. |
| `base` | Override the REST base for this call (the SDK uses it for log ingest). |
| `retry` | Set `false` to disable retries. |

Retries and failures:

- `429` (rate limit) responses are retried for every verb, waiting for the `X-Rate-Limit-Window` header when it is 60 seconds or less.
- Network errors and `502`/`503`/`504` responses are retried for `GET` only.
- With integrated (session) authentication, a `401` or `403` refreshes the CSRF token and retries once.
- Any other failure throws an [`LMError`](#errors).

```js
// Fetch device 42 and request only its ID and display name...
var device = await lm.client.request({ path: "/device/devices/42", query: { fields: "id,displayName" } });

// Update the same device with a PATCH request...
await lm.client.request({
	path: "/device/devices/42",
	verb: "PATCH",
	// Send the new description as the request body...
	body: { description: "Updated from a widget" }
});
```

</details>

<details>
<summary><strong><code>lm.get(path, query, opts)</code> (async)</strong></summary>

Shorthand for a single `GET`. `opts` may contain `version`, `signal` and `retry`.

```js
// Fetch one page with up to five devices and two fields per item...
var response = await lm.get("/device/devices", { size: 5, fields: "id,displayName" });
// response.items, response.total
```

</details>

<details>
<summary><strong><code>lm.getAll(path, opts)</code> (async)</strong></summary>

Fetches every page of a list endpoint and returns `{ items, total }`. It starts at offset 0 and keeps requesting pages until the reported total is reached.

- Endpoints that report a negative total (alerts) are read until a short page arrives.
- If a page comes back empty it stops, with a warning, so it can never loop forever.

| Option | Description |
| --- | --- |
| `filter` | Raw LogicMonitor filter string. |
| `fields` | Comma separated fields to return. |
| `sort` | Sort expression, for example `+displayName` or `-id`. |
| `size` | Page size (default and maximum 1000). |
| `maxItems` | Stop and trim the result after this many items. |
| `onProgress(loaded, total)` | Called after each page. `total` is `undefined` when unknown. |
| `signal` | An `AbortSignal`. |
| `params` | Extra query parameters to send on every page. |

```js
// Fetch all pages of devices whose host status is normal...
var result = await lm.getAll("/device/devices", {
	filter: 'hostStatus:"normal"',
	fields: "id,displayName",
	// Log progress after each page...
	onProgress: function (loaded, total) { lm.debug("Loaded " + loaded + " of " + total); }
});
// Report the number of items fetched and the API's total...
lm.info(result.items.length + " of " + result.total + " devices");
```

</details>

### Errors

#### `lm.LMError`

Every SDK failure (bad usage, network failure, HTTP error status, unparsable JSON) is an `LMError`, which extends `Error`.

| Property | Description |
| --- | --- |
| `message` | For HTTP errors, `API Error: <status> <statusText>` plus LogicMonitor's `errorMessage` when present. |
| `status`, `statusText` | HTTP status, when the error came from a response. |
| `body` | Raw response body text (or a placeholder when unreadable). |
| `code` | LogicMonitor's `errorCode`, when present. |
| `path`, `verb` | The request that failed. |
| `cause` | The underlying error for network and JSON failures. |

```js
try {
	// Try to fetch a device by ID...
	await lm.getDevice(999999999);
} catch (e) {
	// Handle a LogicMonitor 404 as a missing device...
	if (e instanceof lm.LMError && e.status === 404) lm.warn("No such device");
	// Propagate any other error to the caller...
	else throw e;
}
```

### Query builder

`lm.query(resource)` returns a chainable query builder for list endpoints. The last method in the chain (`getItems()`, `first()` and so on) is the one that runs the query and sends the request.

> [!NOTE]
> **Read only:** the builder only sends `GET` requests.

| Method | Type | Purpose |
| --- | --- | --- |
| `addQuery`, `addOrQuery`, `addRawFilter` | Builder | Add filter conditions (AND, OR, raw). |
| `fields`, `orderBy`, `orderByDesc` | Builder | Choose returned fields and sort order. |
| `limit`, `pageSize` | Builder | Limit total items and set the page size. |
| `param`, `signal`, `onProgress` | Builder | Extra parameters, cancellation and progress callback. |
| `getFilter`, `getParams` | Inspect | Show what will be sent; no request. |
| `get`, `getAll`, `getItems`, `first`, `getById`, `count` | Run (async) | Send the request and return results. |

```js
// Start a query for devices...
var items = await lm.query("devices")
	.addQuery("hostStatus", "normal")        // equals
	.addQuery("displayName", "~", "prod")    // contains
	// Add an alternative match for devices whose name differs from lab...
	.addOrQuery("name", "!=", "lab")
	// Return only the ID and display name...
	.fields("id,displayName")
	.orderBy("displayName")                  // or orderByDesc
	// Cap the total number of results...
	.limit(500)
	// Run the query and return the matching items...
	.getItems();
```

<details>
<summary><strong><code>lm.query(resource)</code></strong></summary>

Starts a query. `resource` is a friendly name from the table below or any path beginning with `/`. An unknown name throws an `LMError`.

| Resource | Path |
| --- | --- |
| `devices`, `resources` | `/device/devices` |
| `deviceGroups`, `resourceGroups` | `/device/groups` |
| `alerts` | `/alert/alerts` |
| `websites` | `/website/websites` |
| `websiteGroups` | `/website/groups` |
| `collectors` | `/setting/collector/collectors` |
| `collectorGroups` | `/setting/collector/groups` |
| `dashboards` | `/dashboard/dashboards` |
| `dashboardGroups` | `/dashboard/groups` |
| `widgets` | `/dashboard/widgets` |
| `sdts` | `/sdt/sdts` |
| `auditLogs` | `/setting/accesslogs` |
| `datasources` | `/setting/datasources` |
| `alertRules` | `/setting/alert/rules` |
| `escalationChains` | `/setting/alert/chains` |
| `integrations` | `/setting/integrations` |
| `users` | `/setting/admins` |
| `roles` | `/setting/roles` |

```js
// Start a query using the devices shortcut...
var q = lm.query("devices");
// Query a device's properties by supplying the endpoint path directly...
var custom = lm.query("/device/devices/42/properties");
```

</details>

<details>
<summary><strong><code>.addOrQuery(field, value)</code> / <code>.addOrQuery(field, operator, value)</code></strong></summary>

Same as `addQuery`, but joins the condition to the previous one with LogicMonitor's OR (`||`).

```js
// Match names containing either web or app...
lm.query("devices").addQuery("name", "~", "web").addOrQuery("name", "~", "app");
// filter: name~"web"||name~"app"
```

</details>

<details>
<summary><strong><code>.addQuery(field, value)</code> / <code>.addQuery(field, operator, value)</code></strong></summary>

Adds a condition that is ANDed with the others. With two arguments the operator is equals. Strings are quoted and escaped; numbers and booleans are sent bare.

| Operator | Meaning | Sent as |
| --- | --- | --- |
| `=` (or `==`) | Equals | `:` |
| `!=` | Not equals | `!:` |
| `>` | Greater than | `>` |
| `>=` | Greater than or equal | `>:` |
| `<` | Less than | `<` |
| `<=` | Less than or equal | `<:` |
| `~` (or `contains`) | Contains | `~` |
| `!~` (or `!contains`) | Does not contain | `!~` |

LogicMonitor's own operators (`:`, `!:`, `>:`, `<:`) are accepted too. An unsupported operator throws an `LMError`.

```js
// Combine the filters below with AND...
lm.query("devices")
	// Keep devices with a normal host status...
	.addQuery("hostStatus", "normal")
	// Keep devices of type ID 1 or above...
	.addQuery("deviceType", ">=", 1)
	// Keep display names containing prod...
	.addQuery("displayName", "~", "prod");
// filter: hostStatus:"normal",id>:100,displayName~"prod"
```

</details>

<details>
<summary><strong><code>.addRawFilter(filter)</code></strong></summary>

Adds a raw LogicMonitor filter expression as an AND condition. Use it for syntax the builder doesn't cover. An empty value is ignored.

```js
// Supply a raw API filter for uncleared alerts above severity 3...
lm.query("alerts").addRawFilter("severity>:3,cleared:false");
```

</details>

<details>
<summary><strong><code>.count()</code> (async)</strong></summary>

Returns the number of matching items without downloading them. If the API doesn't report a usable total (alerts), it pages through the ids and counts them.

```js
// Count uncleared critical alerts without fetching the full alert list...
var critical = await lm.query("alerts").addQuery("severity", 4).addQuery("cleared", false).count();
```

</details>

<details>
<summary><strong><code>.fields(list)</code></strong></summary>

Sets the fields to return, as a comma separated string or an array. Requesting fewer fields makes responses much smaller. If unspecified then all fields will be returned.

```js
// Request two fields by passing their names as an array...
lm.query("devices").fields(["id", "displayName"]);
```

</details>

<details>
<summary><strong><code>.first()</code> (async)</strong></summary>

Returns the first matching item, or `null` when nothing matches. Requests only one item.

```js
// Read the first device with this display name...
var device = await lm.query("devices").addQuery("displayName", "web01").first();
```

</details>

<details>
<summary><strong><code>.get(offset)</code> (async)</strong></summary>

Fetches a single page, starting at `offset` (default 0), and returns `{ items, total }`. `total` is LogicMonitor's reported total, which can be negative for endpoints such as alerts.

```js
// Fetch one page of up to 50 devices starting at offset 100...
var page = await lm.query("devices").pageSize(50).get(100);
```

</details>

<details>
<summary><strong><code>.getAll()</code> (async)</strong></summary>

Fetches every page (see `lm.getAll`) and returns `{ items, total }`.

```js
// Fetch every page of devices whose host status is dead...
var result = await lm.query("devices").addQuery("hostStatus", "dead").getAll();
```

</details>

<details>
<summary><strong><code>.getById(id)</code> (async)</strong></summary>

Fetches one item by id (`<path>/<id>`). Honors `.fields()`. Filters are not applied.

```js
// Fetch device 42 with the selected fields...
var device = await lm.query("devices").fields("id,displayName,hostStatus").getById(42);
```

</details>

<details>
<summary><strong><code>.getFilter()</code> / <code>.getParams(offset)</code></strong></summary>

Inspect what will be sent without making a request. `getFilter()` returns the assembled filter string. `getParams(offset)` returns the query parameter object (`size`, `offset`, `fields`, `sort`, `filter`, plus anything added with `param`). Useful for debugging.

```js
// Build a query without sending it to the API...
var q = lm.query("devices").addQuery("hostStatus", "normal").fields("id").orderBy("id");
q.getFilter();     // 'hostStatus:"normal"'
q.getParams(0);    // { size: 1000, offset: 0, fields: "id", sort: "+id", filter: 'hostStatus:"normal"' }
```

</details>

<details>
<summary><strong><code>.getItems()</code> (async)</strong></summary>

Returns the same data as getAll() but with less to unwrap. Using `.getAll()` will return `{items, total}`, while `.getItems()` returns just `items` (a plain array). Both make the same requests and page the same way, so there is no performance difference.

```js
// Fetch the matching devices across pages and return only the items...
var devices = await lm.query("devices").fields("id,displayName").getItems();
```

</details>

<details>
<summary><strong><code>.limit(n)</code></strong></summary>

Limits the total number of items returned by `getAll()` and `getItems()`. When `n` is smaller than the page size, the page size is reduced to `n` too, so no extra items are downloaded.

```js
// Return up to ten alerts, sorted newest first...
var newest = await lm.query("alerts").orderByDesc("startEpoch").limit(10).getItems();
```

</details>

<details>
<summary><strong><code>.onProgress(fn)</code></strong></summary>

Sets a callback for `getAll()` and `getItems()`, called after each page with `(loaded, total)`.

```js
// Register a callback to report pagination progress...
lm.query("devices").onProgress(function (loaded, total) {
	// Display how many items have loaded out of the reported total...
	status.textContent = loaded + " of " + total;
});
```

</details>

<details>
<summary><strong><code>.orderBy(field)</code> / <code>.orderByDesc(field)</code></strong></summary>

Sorts ascending (`+field`) or descending (`-field`). Only one sort field is kept; the last call wins.

```js
// Sort alerts by start time, newest first...
lm.query("alerts").orderByDesc("startEpoch");
```

</details>

<details>
<summary><strong><code>.pageSize(n)</code></strong></summary>

Sets the page size used for requests (1 to 1000, default 1000).

```js
// Request up to 200 devices per page...
lm.query("devices").pageSize(200);
```

</details>

<details>
<summary><strong><code>.param(key, value)</code></strong></summary>

Adds an extra query parameter sent with every request (for example `format` or `start`).

```js
// Pass needMessage through as an API query parameter...
lm.query("alerts").param("needMessage", true);
```

</details>

<details>
<summary><strong><code>.signal(abortSignal)</code></strong></summary>

Attaches an `AbortSignal` so the request (and any further pages) can be cancelled.

```js
// Create a controller that can cancel the request...
var controller = new AbortController();
// Pass its signal to the query before fetching items...
var pending = lm.query("devices").signal(controller.signal).getItems();
controller.abort();    // pending rejects with an AbortError
```

</details>

### Shortcuts

Shortcuts are thin wrappers over the query builder for common requests. **All shortcuts are read only** (they send only `GET` requests), as is the whole query builder.

**List shortcuts** return an array of every matching item and take one optional `opts` object:

| Option | Description |
| --- | --- |
| `filter` | A raw filter string, an object of field names and the values they must equal (`{ hostStatus: "normal" }`), or an array of `[field, operator, value]` entries. |
| `fields` | Comma separated fields to return. |
| `sort` | Raw sort expression, for example `"-startEpoch"`. |
| `size` | Page size. |
| `maxItems` | Maximum number of items. |
| `onProgress(loaded, total)` | Progress callback. |
| `signal` | An `AbortSignal`. |

| Shortcut | Resource |
| --- | --- |
| `lm.getAlertRules(opts)`, `lm.getEscalationChains(opts)`, `lm.getIntegrations(opts)` | alert rules, escalation chains, integrations |
| `lm.getAlerts(opts)` | alerts |
| `lm.getAuditLogs(opts)` | audit (access) logs |
| `lm.getCollectors(opts)`, `lm.getCollectorGroups(opts)` | collectors and collector groups |
| `lm.getDashboards(opts)`, `lm.getDashboardGroups(opts)` | dashboards and dashboard groups |
| `lm.getDatasources(opts)` | datasource definitions |
| `lm.getDeviceGroups(opts)` | device groups |
| `lm.getDevices(opts)` | devices |
| `lm.getSDTs(opts)` | scheduled downtime |
| `lm.getWebsites(opts)`, `lm.getWebsiteGroups(opts)` | websites and website groups |
| `lm.getWidgets(opts)` | widgets |

```js
// Object of field/value matches...
var normal = await lm.getDevices({ filter: { hostStatus: "normal" }, fields: "id,displayName" });

// Array of [field, operator, value]...
// Select uncleared alerts at severity 3 or higher...
var recent = await lm.getAlerts({
	filter: [["cleared", "=", false], ["severity", ">=", 3]],
	// Sort by start time, newest first...
	sort: "-startEpoch",
	// Cap the result at 100 alerts...
	maxItems: 100
});

// Raw filter string...
var prod = await lm.getDevices({ filter: 'displayName~"prod"' });
```

**By-id shortcuts** return one item. They take the id and the same `opts` (only `fields` and `signal` apply):

| Shortcut | Returns |
| --- | --- |
| `lm.getAlert(id, opts)` | One alert. |
| `lm.getCollector(id, opts)` | One collector. |
| `lm.getDashboard(id, opts)` | One dashboard. |
| `lm.getDatasource(id, opts)` | One datasource definition. |
| `lm.getDevice(id, opts)` | One device (resource). |
| `lm.getDeviceGroup(id, opts)` | One device group. |
| `lm.getWebsite(id, opts)` | One website. |
| `lm.getWidget(id, opts)` | One widget. |

```js
// Fetch one device, including its custom properties...
var device = await lm.getDevice(42, { fields: "id,displayName,customProperties" });
var alert = await lm.getAlert("DS12345");    // alert ids are strings
```

#### Sub-collections

These take a parent id first and then the usual list `opts`, and return arrays.

| Shortcut | Returns |
| --- | --- |
| `lm.getDashboardWidgets(dashboardId, opts)` | Widgets on a dashboard. |
| `lm.getDeviceDataSources(deviceId, opts)` | The resource's datasource records (device datasources). |
| `lm.getDeviceGroupDevices(groupId, opts)` | Resources in a group. |
| `lm.getDeviceInstances(deviceId, deviceDataSourceId, opts)` | Instances for a device datasource. Takes the **device datasource id**, not the datasource id. |
| `lm.getProperties(deviceId, opts)` | The resource's properties. |

```js
// Find the DataSource attached to device 42...
var dds = await lm.getDeviceDataSources(42, { filter: { dataSourceName: "SNMP_Network_Interfaces" } });
// List instances using the device DataSource ID...
var instances = await lm.getDeviceInstances(42, dds[0].id);
```

#### Datasource and data helpers

Helpers for finding a resource's datasource instances by name, reading time series data, and working with property and status values.

These helpers use three related terms that are easy to mix up:

| Term | Meaning |
| --- | --- |
| Datasource | The monitoring definition, for example `SNMP_Network_Interfaces`. It has its own `id` (the datasource id). |
| Device datasource | The link between one resource and one datasource. It has a different `id`, which `getDeviceInstances`, `getInstanceData` and `getGraphData` need. |
| Instance | One monitored item within a device datasource, for example a single network interface. |

<details>
<summary><strong><code>lm.getDatasourceId(datasource, opts)</code> (async)</strong></summary>

Resolves a datasource name to the datasource `id`. A numeric value (number or digit string) is treated as an id and returned without a request. A name is matched exactly against `/setting/datasources`. Throws an `LMError` if the value is empty or no datasource has that name. `opts` may contain `signal`.

```js
var id = await lm.getDatasourceId("SNMP_Network_Interfaces");   // 1234 (looked up)
var same = await lm.getDatasourceId(1234);     // 1234 (no request)
```

</details>

<details>
<summary><strong><code>lm.getDatasourceInstances(deviceId, datasource, opts)</code> (async)</strong></summary>

The easiest way to list a datasource's instances on a resource. It resolves the datasource name to an id, finds the resource's device datasource, and lists its instances. Returns an empty array if the datasource is not applied to the resource, and throws if the datasource name doesn't exist. `opts` takes the usual list options.

```js
// Look up the named DataSource on device 42 and return selected fields for its instances...
var cpus = await lm.getDatasourceInstances(42, "SNMP_Network_Interfaces", { fields: "id,name,alertStatus" });
```

</details>

<details>
<summary><strong><code>lm.getDeviceDataSource(deviceId, datasource, opts)</code> (async)</strong></summary>

Returns the record linking a resource to a datasource (the "device datasource"), or `null` when the datasource is not applied to the resource. `datasource` is a name or datasource id. The record's `id` is what `getDeviceInstances`, `getInstanceData` and `getGraphData` need, and it is different from the datasource id.

```js
// Find the named DataSource attached to device 42...
var dds = await lm.getDeviceDataSource(42, "SNMP_Network_Interfaces");
// Log its device DataSource ID when a match exists...
if (dds) lm.info("Device datasource id: " + dds.id);
```

</details>

<details>
<summary><strong><code>lm.getGraphData(deviceId, deviceDataSourceId, instanceId, graphId, opts)</code> (async)</strong></summary>

Returns data for one instance graph.

| Option | Description |
| --- | --- |
| `start`, `end` | Time range in epoch seconds. |
| `signal` | An `AbortSignal`. |

```js
// Fetch 24 hours of data for graph 7 on the selected instance...
var graph = await lm.getGraphData(42, dds.id, instance.id, 7, { start: now - 86400, end: now });
```

</details>

<details>
<summary><strong><code>lm.getInstanceData(deviceId, deviceDataSourceId, instanceId, opts)</code> (async)</strong></summary>

Returns time series data for one instance. Without `start` and `end`, LogicMonitor returns its default recent window.

| Option | Description |
| --- | --- |
| `start`, `end` | Time range in epoch seconds. |
| `datapoints` | Comma separated datapoint names to return. |
| `signal` | An `AbortSignal`. |

```js
// Convert the current time to Unix seconds...
var now = Math.floor(Date.now() / 1000);
// Fetch the past hour of datapoint history for the selected instance...
var data = await lm.getInstanceData(42, dds.id, instance.id, { start: now - 3600, end: now });
// data.dataPoints, data.time, data.values
```

</details>

<details>
<summary><strong><code>lm.getProperty(device, name, fallback)</code></strong></summary>

Reads a property from a device object that was fetched with property fields. Searches `customProperties`, `systemProperties`, `autoProperties`, then `inheritedProperties`, in that order, and returns the first match. Returns `fallback` if not found. This is synchronous and makes no request.

```js
// Fetch the device and include all supported property groups...
var device = await lm.getDevice(42, { fields: "id,customProperties,systemProperties,autoProperties,inheritedProperties" });
// Read the location property, using Unknown when it is absent...
var site = lm.getProperty(device, "location", "Unknown");
```

</details>

<details>
<summary><strong><code>lm.getStatusColor(status, fallback)</code></strong></summary>

Returns LogicMonitor's color for a status. Matching ignores case and surrounding whitespace.

| Status | Color |
| --- | --- |
| Critical | `#DA331A` |
| Error | `#F57202` |
| Warning | `#F5CA1E` |
| SDT | `#74D4E5` |
| Acknowledged | `#AD36BF` |
| Cleared, None | `#6BAE3A` |

Aliases `warn`, `ack`, `acked` and `clear` are accepted. Numeric alert severities are accepted too, as a number or numeric string: `2` Warning, `3` Error, `4` Critical. Unknown values return `fallback` (default `null`).

```js
lm.getStatusColor("critical");      // "#DA331A"
lm.getStatusColor(3);               // "#F57202"
lm.getStatusColor("bogus", "#999"); // "#999"
// Color the row by alert severity, with a transparent fallback...
row.style.backgroundColor = lm.getStatusColor(alert.severity, "transparent");
```

</details>

<details>
<summary><strong><code>lm.getWidgetData(widgetId, opts)</code> (async)</strong></summary>

Returns the data behind a dashboard widget.

| Option | Description |
| --- | --- |
| `start`, `end` | Time range in epoch seconds. |
| `signal` | An `AbortSignal`. |

```js
// Fetch the data for dashboard widget 1234...
var data = await lm.getWidgetData(1234);
```

</details>

### Context helpers

Useful helpers for capturing information about a widget itself and the dashboard it's running in.

**Read only with respect to the portal:** these helpers make no API calls. Most only read the page. The exceptions that change the page (cookies, styles, iframe size) are `setCookie`, `deleteCookie`, `injectParentStyle`, `injectStyle`, `setStyleIfChanged`, `resizeFrame`, `onReady` and `observeSize`; they affect the browser only.

When the parent page is unreachable, these helpers return `null`, `''` or `false` instead of throwing. Reading or styling the parent page requires the portal's **Allow Scripts in Dashboard Text Widgets** setting, and the iframe must be same-origin with the portal.

| Function | Purpose |
| --- | --- |
| `dashboardId()`, `portal()` | Current dashboard id and portal host name. |
| `isEmbedded()`, `parentDocument()` | Whether the parent page is readable, and its document. |
| `widgetFrame()`, `widgetElement()`, `widgetId()` | This widget's iframe, the element around it, and that element's id. |
| `widgetContainer()`, `widgetTitle()`, `widgetParent()` | The widget card, its title, and the grid cell holding it. |
| `globalData(path, fallback)` | Read from the portal's `LMGlobalData`. |
| `getToken(elementId, fallback)` | Read a widget token, ignoring unresolved placeholders. |
| `sanitizeId(id)`, `scopedKey(base)` | Build safe, per-widget keys. |
| `getCookie`, `setCookie`, `deleteCookie`, `getJsonCookie` | Cookie helpers. |
| `injectStyle(id, css)` | Add a style to this widget's own document. |
| `injectParentStyle(id, css)`, `setStyleIfChanged(el, prop, value)` | Style the parent page. |
| `contentHeight()`, `measureContentHeight()`, `resizeFrame(px)`, `fitFrameToContent()`, `onReady(fn)`, `observeSize(fn, el)` | Size and lifecycle helpers. |

#### `lm.context.selectors`

An object holding the CSS selectors for LogicMonitor's generated markup. If a portal update breaks `widgetContainer()` or `widgetTitle()`, override them here.

| Key | Default | Used by |
| --- | --- | --- |
| `widget` | `div[id][class*="DashboardWidgetsGrid__StyledWidget"]` | `widgetContainer()` |
| `title` | `p.MuiTypography-root` | `widgetTitle()` |

```js
// Override the CSS selector used to find the widget title...
lm.context.selectors.title = "h2.newTitleClass";
```

<details>
<summary><strong><code>lm.context.contentHeight()</code></strong></summary>

Returns the current height of this document's `<html>` element in pixels. Unlike `scrollHeight`, it can be smaller than the iframe, but once the iframe has been sized the `<html>` element may be stretched to match it (for example in quirks mode), so the value can grow without shrinking. To resize a frame that may need to shrink, use `lm.context.measureContentHeight()` or `lm.context.fitFrameToContent()` instead.

```js
// Get the widget content height in pixels...
var px = lm.context.contentHeight();
```

</details>

<details>
<summary><strong><code>lm.context.measureContentHeight()</code></strong></summary>

Returns the real content height in pixels, even after the iframe has been sized. It falls back to `contentHeight()` if the iframe isn't reachable.

Note: It briefly collapses the iframe to `0px`, measures the `<html>` element, and restores the previous height. This happens synchronously, so nothing is painted at the collapsed size. 

```js
// Measure how much vertical space the widget content needs...
var px = lm.context.measureContentHeight();
```

</details>

<details>
<summary><strong><code>lm.context.fitFrameToContent()</code></strong></summary>

Resizes this widget's iframe to fit its content, growing or shrinking as needed, and returns the content height in pixels. This is `measureContentHeight()` followed by `resizeFrame()`.

```js
// Fit the frame to its content whenever the observed size changes...
lm.context.observeSize(lm.context.fitFrameToContent);
```

</details>

<details>
<summary><strong><code>lm.context.dashboardId()</code></strong></summary>

Returns the numeric id of the current dashboard, taken from the parent page's URL (for example `/dashboards-2338`), or `''` if it can't be determined.

```js
var id = lm.context.dashboardId();   // "2338"
// Use the dashboard ID to fetch its details...
var dashboard = await lm.getDashboard(id);
```

</details>

<details>
<summary><strong><code>lm.context.deleteCookie(name, path)</code></strong></summary>

Deletes a cookie (`path` defaults to `/`).

```js
// Get the current widget ID for the cookie name...
var widgetId = lm.context.widgetId();
// Delete the cookie for this widget...
lm.context.deleteCookie("myPrefs_" + widgetId);
```

</details>

<details>
<summary><strong><code>lm.context.getCookie(name)</code></strong></summary>

Returns the decoded value of a cookie, or `null` if it doesn't exist.

```js
// Get the current widget ID for the cookie name...
var widgetId = lm.context.widgetId();
// Read the widget's cookie as a raw string...
var raw = lm.context.getCookie("myPrefs_" + widgetId);
```

</details>

<details>
<summary><strong><code>lm.context.getJsonCookie(name, fallback)</code></strong></summary>

Reads a cookie and parses it as JSON, returning `fallback` (default `null`) if the cookie is missing or isn't valid JSON.

```js
// Create a cookie key scoped to the current dashboard and widget...
var key = lm.context.scopedKey("prefs");
// Save view preferences as JSON...
lm.context.setCookie(key, { zoom: 5, layer: "traffic" });
// Read the saved preferences or use a default zoom when the cookie is unavailable...
var prefs = lm.context.getJsonCookie(key, { zoom: 3 });
// Remove the saved preferences...
lm.context.deleteCookie(key);
```

</details>

<details>
<summary><strong><code>lm.context.getToken(elementId, fallback)</code></strong></summary>

Reads the text of a hidden element that holds a widget token (for example `##apiKey##`). Returns `fallback` (default `null`) if the element is missing, empty, or still contains an unresolved placeholder.

```html
<div id="regionToken" style="display:none">##region##</div>
<script>
	// Read the rendered dashboard token, with us-east as the default...
	var region = lm.context.getToken("regionToken", "us-east");
</script>
```

</details>

<details>
<summary><strong><code>lm.context.injectParentStyle(id, css)</code></strong></summary>

Adds a `<style>` element to the parent page once, identified by `id`. The widget's card lives in the parent page, outside your iframe, so rules that target it (for example hover effects) must go there. Returns `true` if the style exists afterward (including when it was already added), `false` if the parent isn't reachable.

```js
// Add a hover style to the parent dashboard document...
lm.context.injectParentStyle("myWidgetStyle", ".myWidget:hover { border: 1px solid #ddd !important; }");
// Apply the class to this widget so the style takes effect...
lm.context.widgetContainer().classList.add("myWidget");
```

To style content your widget renders itself, use `lm.context.injectStyle` instead: a style added to the parent page cannot reach inside the widget's iframe.

</details>

<details>
<summary><strong><code>lm.context.injectStyle(id, css)</code></strong></summary>

Adds a `<style>` element to this widget's own document once, identified by `id`. Use it to style the content your widget renders (tables, lists and so on), including overriding LogicMonitor's default text widget styles. Rules that target the widget card or other parent page elements belong in `injectParentStyle` instead, because CSS does not cross the iframe boundary in either direction. Returns `true` if the style exists afterward (including when it was already added), `false` if the document is unavailable.

```js
// Add table borders inside the widget document...
lm.context.injectStyle("deviceTableStyle", "#deviceList table, #deviceList th, #deviceList td { border: 1px solid #ccc; }");
```

</details>

<details>
<summary><strong><code>lm.context.isEmbedded()</code></strong></summary>

Returns `true` when the script runs inside an iframe whose parent page is readable. Returns `false` when it runs standalone or the parent is cross-origin.

```js
// Warn when the widget is running outside a dashboard...
if (!lm.context.isEmbedded()) lm.warn("Running outside a dashboard; parent helpers are unavailable.");
```

</details>

<details>
<summary><strong><code>lm.context.observeSize(fn, element)</code></strong></summary>

Watches an element (default the `<html>` element) for size changes with a `ResizeObserver` and calls `fn` once per animation frame, no matter how many resize notifications arrive. Returns a function that stops observing. Returns a no-op function if `ResizeObserver` is unavailable.

```js
// Watch the widget content for size changes and keep a function to stop watching...
var stop = lm.context.observeSize(function () {
	// Resize the frame to fit the current content...
	lm.context.fitFrameToContent();
});
// Stop watching when the widget no longer needs size updates...
// stop();
```

</details>

<details>
<summary><strong><code>lm.context.onReady(fn)</code></strong></summary>

Calls `fn` once the document has loaded, or immediately if it already has. This is very useful if your script performs any DOM lookups (example: `document.getElementById("resourceSelect")`) since LogicMonitor Text widgets may start to run the script before the widget's elements are fully rendered.

```js
// Run initialization after the widget document is ready...
lm.context.onReady(function () { init(); });
```

</details>

<details>
<summary><strong><code>lm.context.parentDocument()</code></strong></summary>

Returns the dashboard page's `document`, or `null` when not embedded.

```js
// Get the parent document if it is accessible...
var doc = lm.context.parentDocument();
// Count its iframes, or use zero if the parent is unavailable...
var gridCount = doc ? doc.querySelectorAll("iframe").length : 0;
```

</details>

<details>
<summary><strong><code>lm.context.portal()</code></strong></summary>

Returns the portal host name.

```js
// Read the hostname of the LogicMonitor portal...
lm.context.portal();   // "company.logicmonitor.com"
```

</details>

<details>
<summary><strong><code>lm.context.resizeFrame(height)</code></strong></summary>

Sets this widget's iframe height in pixels (rounded, never negative), only if it changed. Returns `true` when the height changed.

```js
// Set the widget frame height to 300 pixels...
lm.context.resizeFrame(300);
```

</details>

<details>
<summary><strong><code>lm.context.sanitizeId(id)</code></strong></summary>

Replaces every character other than letters, digits, `_` and `-` with `_`, so a value is safe in a cookie name or key.

```js
// Convert spaces and punctuation to underscores for a safe ID...
lm.context.sanitizeId("widget 12:3");   // "widget_12_3"
```

</details>

<details>
<summary><strong><code>lm.context.scopedKey(base)</code></strong></summary>

Builds a key unique to the current dashboard and widget: `base_dashboardId_widgetId` (`default` replaces the dashboard id when unknown, and the widget part is omitted when unknown). Use it so several widgets, or several copies of one widget, don't overwrite each other's saved settings.

```js
// Build a key that includes the dashboard and widget IDs...
var key = lm.context.scopedKey("mapOptions");   // "mapOptions_2338_w123"
```

</details>

<details>
<summary><strong><code>lm.context.setCookie(name, value, opts)</code></strong></summary>

Writes a cookie. Non-string values are stored as JSON.

| Option | Default | Description |
| --- | --- | --- |
| `maxAge` | one year | Lifetime in seconds. |
| `path` | `/` | Cookie path. |
| `sameSite` | `Lax` | SameSite attribute. |

```js
// Get the widget ID so the preference cookie is unique to this widget...
var widgetId = lm.context.widgetId();
// Save the zoom preference for one day...
lm.context.setCookie("myPrefs_" + widgetId, { zoom: 5 }, { maxAge: 86400 });
```

</details>

<details>
<summary><strong><code>lm.context.setStyleIfChanged(element, property, value)</code></strong></summary>

Sets an inline style (camelCase property) only if it differs from the current value, and returns `true` when it changed something. Avoids needless layout and resize cycles, especially inside size observers.

```js
// Set the card height only if the existing value differs...
lm.context.setStyleIfChanged(card, "height", "80px");
```

</details>

<details>
<summary><strong><code>lm.context.widgetContainer()</code></strong></summary>

Returns the outer styled widget card in the parent page. This is the element to style when you want to change how the widget looks (background, border, height). If LogicMonitor's markup no longer matches `lm.context.selectors.widget`, it falls back to `widgetElement()`.

```js
// Find the dashboard element that contains the widget...
var card = lm.context.widgetContainer();
// Clear the card background override if that element is available...
if (card) card.style.backgroundColor = "unset";
```

</details>

<details>
<summary><strong><code>lm.context.widgetElement()</code></strong></summary>

Returns the nearest element with an `id` that contains the widget iframe, or `null`.

```js
// Get the widget element in the parent dashboard...
var element = lm.context.widgetElement();
```

</details>

<details>
<summary><strong><code>lm.context.widgetFrame()</code></strong></summary>

Returns this widget's `<iframe>` element in the parent page. Uses `window.frameElement` and falls back to searching the parent page for the iframe whose window is this one. Returns `null` when unavailable.

```js
// Find the iframe hosting this widget...
var frame = lm.context.widgetFrame();
// Remove the iframe border when the frame is available...
if (frame) frame.style.border = "none";
```

</details>

<details>
<summary><strong><code>lm.context.widgetId()</code></strong></summary>

Returns the `id` of that element (the widget id), or `null`.

```js
// Read the ID of the current widget...
var widgetId = lm.context.widgetId();
```

</details>

<details>
<summary><strong><code>lm.context.widgetParent()</code></strong></summary>

Returns the parent element of the widget card (the dashboard grid cell), or `null`.

```js
// Get the parent element around the widget...
var cell = lm.context.widgetParent();
// Align the parent's items to the end of its cross axis if it is available...
if (cell) cell.style.alignItems = "flex-end";
```

</details>

<details>
<summary><strong><code>lm.context.widgetTitle()</code></strong></summary>

Returns the widget's title element in the parent page, or `null`.

```js
// Find the widget title element...
var title = lm.context.widgetTitle();
// Increase its font size when the title is available...
if (title) title.style.fontSize = "xx-large";
```

</details>

### Logging


Messages go to the browser console with a `[widgetName]` prefix, any custom destinations you register (called "transports"), and optionally LM Logs (see [LM Logs forwarding](#lm-logs-forwarding) below). Entries are redacted before they go anywhere: bearer tokens and LMv1 headers in messages are replaced, and metadata keys such as `token`, `secret`, `password`, `authorization`, `accessKey` and `apiKey` are masked.

**Writes log data only:** console logging has no portal effect. With LM Logs forwarding enabled, entries are `POST`ed to LM Logs (the only non-`GET` request the SDK sends on its own). It never changes portal configuration.

| Function | Purpose |
| --- | --- |
| `lm.debug`, `lm.info`, `lm.warn`, `lm.error` | Write a message at that level. |
| `lm.setLevel`, `lm.getLevel` | Set or read the minimum level written. |
| `lm.logger.addTransport` | Add a custom destination. |
| `lm.logger.flush` | Send queued LM Logs entries now. |

<details>
<summary><strong><code>lm.debug(message, meta)</code> (also <code>info</code>, <code>warn</code>, <code>error</code>)</strong></summary>

Write a message at that level. `message` can be a string, an `Error` or any object (non-strings are converted to text). `meta` is optional structured data shown next to the message in the console and sent with LM Logs entries. Messages below the current level are ignored.

```js
// Log the full API response at debug level...
lm.debug("Raw response", response);
// Log a count of the loaded devices...
lm.info("Loaded " + devices.length + " devices");
// Warn about the missing location and include the device ID...
lm.warn("Device has no location property", { deviceId: 42 });
try {
	// Try to load device 1...
	await lm.getDevice(1);
} catch (e) {
	// Log the error with context about the operation that failed...
	lm.error(e, { step: "load device" });
}
```

</details>

<details>
<summary><strong><code>lm.logger.addTransport(fn)</code></strong></summary>

Registers a custom destination. `fn` receives each entry that passes the level filter: `{ level, msg, timestamp, widget, meta }`. Exceptions thrown by a transport (a custom log destination) are ignored so they can never break the widget. Returns a function that removes the transport.

```js
// Register a handler for log entries and keep its removal function...
var remove = lm.logger.addTransport(function (entry) {
	// Show only error entries in the widget banner...
	if (entry.level === "error") errorBanner.textContent = entry.msg;
});
// Unregister the handler when it is no longer needed...
// remove();
```

</details>

<details>
<summary><strong><code>lm.setLevel(level)</code> / <code>lm.getLevel()</code></strong></summary>

`setLevel` sets the minimum level written: `'debug'`, `'info'`, `'warn'`, `'error'` or `'silent'`. It returns `lm`, and throws an `LMError` for an unknown level. `getLevel` returns the current level name. The default is `'info'`.

```js
// Enable debug logging...
lm.setLevel("debug");
// Read back the active log level...
lm.getLevel();   // "debug"
```

</details>

#### LM Logs forwarding

To keep log messages, configure your widget to forward them to LM Logs using the following:

```js
// Configure forwarding to LogicMonitor Logs...
lm.configure({
	logs: {
		// Turn on log forwarding...
		enabled: true,
		resourceId: { "system.hostname": "dashboard-widgets" },  // to match to a monitored resource
		// Send when 50 entries are queued...
		batchSize: 50,
		// Send after five seconds even if the batch is still waiting for more entries...
		flushMs: 5000
	}
});
```

| `logs` option | Default | Description |
| --- | --- | --- |
| `enabled` | `false` | Turns forwarding on. |
| `resourceId` | `null` | Required. Properties that identify a monitored resource, sent as `_lm.resourceId`. Without it, entries are dropped with one console warning. |
| `batchSize` | `50` | Send when this many entries are queued. |
| `flushMs` | `5000` | Send after this many milliseconds if the batch isn't full. |
| `maxQueue` | `1000` | Oldest entries are dropped beyond this. |
| `endpoint` | `/rest/log/ingest` | Ingest URL. |
| `signPath` | `/log/ingest` | Path used to sign LMv1 requests. |

Entries are batched and POSTed to the ingest endpoint, and flushed on batch size, the timer, `pagehide` and `visibilitychange`. Failed batches are dropped with a single console warning. The ingest endpoint requires bearer or LMv1 credentials with log ingest permission; it may not accept integrated session auth.

<details>
<summary><strong><code>lm.logger.flush()</code> (async)</strong></summary>

Sends the queue immediately and resolves to `true` when the batch was sent (or there was nothing to send) and `false` on failure. You rarely need it, but it is useful before navigating away.

```js
// Queue an informational message...
lm.info("Widget finished loading");
// Send the current batch immediately and capture whether it succeeded...
var ok = await lm.logger.flush();
```

</details>

### Utilities

General-purpose helpers useful during widget development. All are read only.

| Function | Purpose |
| --- | --- |
| `lm.buildFilterValue(value)` | Quote a value for a raw filter string. |
| `lm.debounce(fn, delay)` | Delay a function until calls stop. |
| `lm.escapeHtml(value)` | Escape text for safe insertion into HTML. |
| `lm.formatDate(epoch)` | Format epoch seconds or milliseconds as local time. |
| `lm.isTruthy(value)` | Interpret `true`, `yes`, `y`, `1` and `on` as true. |
| `lm.nil(value)` | True for null, empty or unresolved `##token##` values. |
| `lm.sleep(ms, signal)` | Promise that resolves after a delay. |

<details>
<summary><strong><code>lm.buildFilterValue(value)</code></strong></summary>

Formats a value as the right-hand side of a LogicMonitor filter term. Numbers and booleans are returned bare; everything else is converted to a string, wrapped in double quotes, with backslashes and quotes escaped. The query builder uses this internally; use it when assembling a raw filter string by hand.

```js
lm.buildFilterValue(5);          // 5
lm.buildFilterValue('a"b');      // "a\"b"
// Escape user input before inserting it into a filter...
var filter = "displayName:" + lm.buildFilterValue(userInput);
```

</details>

<details>
<summary><strong><code>lm.debounce(fn, delay = 300)</code></strong></summary>

Returns a wrapper that calls `fn` only after `delay` milliseconds have passed without another call, using the most recent arguments. The wrapper has a `cancel()` method that drops a pending call, for example when the widget is torn down.

```js
// Wait for 500 ms of inactivity before loading devices...
var refresh = lm.debounce(loadDevices, 500);
// Restart the wait each time the user types...
searchBox.addEventListener("input", refresh);

// Later, for example when the widget is removed, drop any call that is still waiting...
refresh.cancel();
```

</details>

<details>
<summary><strong><code>lm.escapeHtml(value)</code></strong></summary>

Escapes `&`, `<`, `>`, `"` and `'` so a value can be inserted into HTML as text. `null` and `undefined` become an empty string. Use it before building HTML with `innerHTML` from API data such as device names or descriptions.

```js
// Escape the display name before putting it inside HTML...
el.innerHTML = "<b>" + lm.escapeHtml(device.displayName) + "</b>";
```

</details>

<details>
<summary><strong><code>lm.formatDate(epoch)</code></strong></summary>

Formats an epoch timestamp as a local date and time string (`toLocaleString`). The function works out the unit from the size of the number: values below "1000000000000" (current timestamps in seconds have 10 digits) are treated as seconds, which is what the LogicMonitor API returns, and larger values (13 digits) are treated as milliseconds. Invalid, zero or negative input returns an empty string.

```js
lm.formatDate(1700000000);      // seconds, as returned by alerts (startEpoch)
lm.formatDate(Date.now());      // milliseconds
lm.formatDate("bad");           // ""
```

</details>

<details>
<summary><strong><code>lm.isTruthy(value)</code></strong></summary>

Returns `true` for `true` or the strings `true`, `yes`, `y`, `1` and `on` (case-insensitive, trimmed). Everything else, including nil values and unresolved placeholders, returns `false`. Handy for checkbox-style widget tokens.

```js
lm.isTruthy("Yes");            // true
lm.isTruthy("off");            // false
lm.isTruthy("##showLegend##"); // false
```

</details>

<details>
<summary><strong><code>lm.nil(value)</code></strong></summary>

Returns `true` when the value is `null`, `undefined`, an empty or whitespace-only string, or an unresolved `##token##` placeholder. Use it to test widget token values. Numbers, `0` and `false` are not nil.

```js
lm.nil("");               // true
lm.nil("##apiKey##");     // true (placeholder LogicMonitor did not replace)
lm.nil("abc");            // false
lm.nil(0);                // false
```

</details>

<details>
<summary><strong><code>lm.sleep(ms, signal)</code></strong></summary>

Returns a promise that resolves after `ms` milliseconds. If an optional `AbortSignal` aborts first, the promise rejects with an `AbortError`. Use it for polling loops and manual backoff.

```js
// Wait two seconds before continuing...
await lm.sleep(2000);
await lm.sleep(10000, controller.signal);   // rejects if controller.abort() is called
```

</details>

### Charts add-on

`lm-charts.js` is an optional add-on that plots SDK data. By default it draws with the portal's built-in charting engine [Highcharts](https://www.highcharts.com), but makes [Apache ECharts](https://echarts.apache.org) available as well depending on your preference. It adds `lm.charts` to the global `lm` and to every instance made with `lm.create()`. Load it after the SDK:

```html
<script src="https://cdn.jsdelivr.net/gh/logicmonitor/custom_widgets@main/sdk/lm-sdk.js"></script>
<script src="https://cdn.jsdelivr.net/gh/logicmonitor/custom_widgets@main/sdk/lm-charts.js"></script>
```

The add-on works in three steps:

1. **Adapters** turn API responses into a small, normalized shape: series for time charts, slices for pie charts, categories for bar charts. They are plain functions that make no requests.
2. **Renderers** pick an engine–HighCharts (the default) or ECharts–and draw a chart into an element.
3. Each renderer returns a **handle** you use to update or remove the chart.

```html
<div id="chart" style="height: 300px;">Loading...</div>
<script>
	// Wait until the chart container is ready...
	lm.context.onReady(async function () {
		// Get the current time as a timestamp in seconds...
		var end = Math.floor(Date.now() / 1000);
		// Fetch metric data for a given device ID, datasource ID, instance ID, and graph ID for the past 24 hours...
		var graph = await lm.getGraphData(42, 1234, 5678, 7, { start: end - 86400, end: end });
		// Plot the data as a graph...
		var chart = await lm.charts.timeChart("chart", lm.charts.fromGraphData(graph));
	});
</script>
```

> [!NOTE]
> **Read only:** the add-on sends no API requests of its own. At most it loads the ECharts script, and it draws charts.

#### Engines and licenses

- **Highcharts (primary):** LogicMonitor's dashboard page already loads a licensed copy of Highcharts as `_Highcharts` (a Highmaps build, which includes the core Highcharts chart API). The SDK uses whatever version and series types the portal's build has.
- **ECharts (fallback):** when Highcharts can't be reached (the widget isn't on a dashboard, or the page is a local test), or the portal's build lacks a series type a chart needs (for example `area` for filled graph lines, `networkgraph` or for network diagrams), the add-on loads ECharts for that chart instead. ECharts is free and open source under the Apache-2.0 license. The add-on loads a fixed build (`lm.charts.PINNED_ECHARTS_URL`, currently ECharts 6.1.0 from jsDelivr), never `latest`, and only when a chart needs it. You can also specify to use ECharts for any visualization if you prefer it over Highcharts.

Every handle says which engine drew it (`handle.engine`). [examples/chart-data-probe.html](examples/chart-data-probe.html) shows what your portal's Highcharts offers.

Give each chart container a height (for example `style="height: 300px;"`, or a percentage height). Both engines size the chart to its container.

#### Engine selection and loading

Once `lm-sdk.js` and `lm-charts.js` are loaded, you can call a chart renderer such as `lm.charts.timeChart()` directly. The renderer finds Highcharts and checks that it supports the chart. In the default `auto` mode, it loads ECharts on demand if Highcharts is unavailable or lacks a required series type. No separate engine setup call is required.

The helpers below are available to inspect the available engine, work with an engine's native API, change chart defaults, or match the chart palette in your own UI.

<details>
<summary><strong><code>lm.charts.configure(options)</code></strong></summary>

Use this to change defaults for chart renderers, such as the engine, ECharts script URL, or palette. It returns `lm.charts`. To choose an engine for a single chart, pass `engine` in that renderer's options.

| Option | Description |
| --- | --- |
| `engine` | `auto` (default) uses Highcharts when it can draw the chart and ECharts otherwise. `highcharts` throws an `LMError` instead of falling back. `echarts` always uses ECharts. |
| `src` | A custom ECharts URL, such as a copy you host yourself. It is tried after any per-load `src` and before the pinned jsDelivr URL. |
| `colors` | A default palette (array of colors) for every chart, in place of the portal's. `null` goes back to the portal's palette. |
| `window` | A replacement window, for tests. |

```js
// Use ECharts by default and try this custom script URL before jsDelivr...
lm.charts.configure({ engine: "echarts", src: "https://files.example.com/echarts/6.1.0/echarts.min.js" });
```

</details>

<details>
<summary><strong><code>lm.charts.highcharts()</code></strong></summary>

Use this to inspect the portal's Highcharts version or available series types, or to call the native Highcharts API. It returns the existing Highcharts namespace or `null`. It checks the parent (dashboard) window first and then the widget's own window, looking for `_Highcharts`, `_HighCharts` and `Highcharts` in each, and only accepts an object with a `chart()` function.

```js
// Get the portal's existing Highcharts namespace if it is accessible...
var H = lm.charts.highcharts();
// Log the build and series types it supports...
if (H) lm.info(H.product + " " + H.version + ", series types: " + Object.keys(H.seriesTypes).join(", "));
```

Before drawing with Highcharts, each renderer checks that the build has every series type the chart uses. Under `engine: "auto"` a chart that needs a missing type is drawn with ECharts instead; with `engine: "highcharts"` it throws an `LMError` naming the missing types. A Highcharts chart whose `update()` data needs a missing type (for example a graph that gains an area line) throws the same error.

</details>

<details>
<summary><strong><code>lm.charts.loadECharts(opts)</code> (async)</strong></summary>

Use this when you want to call the native ECharts API. It loads ECharts into the widget's window and resolves to the `echarts` namespace. If `window.echarts` is already loaded, it reuses it. Concurrent callers share one load.

Sources are tried in order until one works:

1. `opts.src`.
2. The `src` set with `lm.charts.configure`.
3. The fixed jsDelivr build.

If every source fails (for example because a Content Security Policy blocks it), it throws an `LMError`, and a later call tries again.

```js
// Load ECharts and get its native API...
var echarts = await lm.charts.loadECharts();
// Create a chart in the gauge element...
var chart = echarts.init(document.getElementById("gauge"));
// Draw a gauge with a CPU reading of 72...
chart.setOption({ series: [{ type: "gauge", data: [{ value: 72, name: "CPU" }] }] });
```

</details>

<details>
<summary><strong><code>lm.charts.palette()</code></strong></summary>

Use this to match the chart colors in your own markup, such as custom legends or swatches. It returns the palette both engines use for series, slices and bars without an explicit color.

1. The `colors` set with `lm.charts.configure`.
2. The portal's Highcharts palette. Its colors are CSS variables (`var(--highcharts-color-0)` and so on) that Highcharts defines with each chart, so the SDK draws a hidden Highcharts renderer in the widget once, and reads them as concrete colors.
3. The SDK's built-in palette, when Highcharts can't be reached.

```js
// Get the default palette used by the renderers...
var colors = lm.charts.palette();
// Fill the swatch with the first palette color...
document.getElementById("swatch").style.background = colors[0];
```

</details>

#### Adapters

Adapters easily turn LogicMonitor API responses or your own records into the data structures that chart renderers accept The same adapted data works with Highcharts and ECharts, so you can prepare it once and reuse it across charts.

The examples below show a few ways to use each adapter. Choose a chart based on what you want to show, then use the adapted data directly or reshape it for that chart.

| If you have… | Start with… | What you can show |
| --- | --- | --- |
| A graph response from `lm.getGraphData()` | `fromGraphData()` to keep the graph's series, labels, colors, and line types | Plot history as lines, areas, or columns with `timeChart()`. Compare peaks with `toCategories()` and `barChart()`, or show the latest value from each series in a `gaugeChart()`. |
| Raw datapoint history from `lm.getInstanceData()` | `fromInstanceData()` to turn each selected datapoint into a series | Plot datapoint trends with `timeChart()`, compare averages with `toCategories()` and `barChart()`, or build a `networkChart()` with the instance linked to one node per datapoint. |
| Data from an existing dashboard widget via `lm.getWidgetData()` | `fromWidgetData()` to adapt it based on the widget type | Replot `series` as history or summarize it. Show `slices` or `categories` as bars, or as a pie or donut when the values are nonnegative parts of a whole. Use a single value from either list in a gauge. |
| Time series you want to compare by average, peak, minimum, or latest value | `toCategories()` to reduce each series to one number | Rank the results with `barChart()`, show shares with `pieChart()` when the values form a whole, or show one result against a known range with `gaugeChart()`. |
| A list of records with a name and a number, such as alert counts by severity | `toSlices()` to map the records to chart items | Show counts by severity with `barChart()`, show their shares with a pie or donut, or extract a count for a gauge with a defined scale. |

For example, one response from `lm.getGraphData()` can feed a history chart, a comparison of peak values, and a speedometer for the latest value of the first series:

```js
// Normalize the graph response once for all three charts...
var series = lm.charts.fromGraphData(graph);
// Plot the series over time...
await lm.charts.timeChart("history", series);
// Compare each series' maximum on a bar chart...
await lm.charts.barChart("peaks", lm.charts.toCategories(series, "max"), { unit: series.unit });
// Select the first series for the speedometer...
var first = series.series[0];
// Draw only when the series has a numeric latest value...
if (first && first.last !== null) {
	// Use a scale appropriate to the metric. This example uses a link rated at 100 Mbps...
	await lm.charts.gaugeChart("latest", { value: first.last, name: first.name, min: 0, max: 100000000 }, {
		// Use the graph's unit in the speedometer labels...
		unit: series.unit
	});
}
```

`fromGraphData()` and `fromInstanceData()` return the same normalized series shape. `series` describes each line and its statistics. Each row in `values` starts with a timestamp in milliseconds and has one value per line, in the same order as `series`:

```js
{
	// Identify this object as normalized time series...
	kind: "series",
	// Carry the graph title into the adapted data...
	title: "Throughput",
	// Record the unit used to label values...
	unit: "bps",
	// Describe each series and include its summary statistics...
	series: [{ id: "InBps", name: "Inbound", color: "#2196F3", type: "area", unit: "bps", min: 50, max: 100, avg: 75, last: 100 }],
	values: [[1700000000000, 50], [1700000060000, 100]],   // [time in ms, value of each series...]
	// Record the start of the time range in milliseconds...
	from: 1700000000000,
	// Record the end of the time range in milliseconds...
	to: 1700000060000
}
```

Missing values ("No Data", NaN, empty) become `null`, which the time chart draws as a gap. Rows are sorted oldest first.

<details>
<summary><strong><code>lm.charts.fromGraphData(graph, opts)</code></strong></summary>

Converts `lm.getGraphData` output (or a graph widget's data) into normalized series. Each line keeps its color, legend name and line type (`line`, `area` or `stack`). It uses LogicMonitor's own min, max and avg when they are numbers, and calculates them otherwise. Lines with `visible: false` are skipped unless `opts.includeHidden` is `true`.

```js
// Convert the graph response into normalized time series...
var series = lm.charts.fromGraphData(graph);
```

</details>

<details>
<summary><strong><code>lm.charts.fromInstanceData(data, opts)</code></strong></summary>

Converts `lm.getInstanceData` output into normalized series, one per datapoint. `opts.datapoints` (array or comma separated names) keeps only those datapoints. `opts.colors` maps datapoint names to colors.

```js
// Fetch one hour of datapoint history...
var data = await lm.getInstanceData(42, dds.id, instance.id, { start: now - 3600, end: now });
// Keep only inbound and outbound octets when adapting the response...
var series = lm.charts.fromInstanceData(data, { datapoints: "InOctets,OutOctets" });
```

</details>

<details>
<summary><strong><code>lm.charts.fromWidgetData(data, opts)</code></strong></summary>

Converts `lm.getWidgetData` output based on the widget type, and the result's `kind` says what came back:

| Widget data | Result |
| --- | --- |
| Graph widgets (anything with `timestamps` and `lines`) | `{ kind: "series", ... }` |
| `pieChart` | `{ kind: "slices", title, slices }` |
| `bigNumber` | `{ kind: "categories", title, categories }` |
| `table` | `{ kind: "categories", title, column, categories }`, one per row, using column `opts.column` (index or header name, default the first) |

Other widget types throw an `LMError`.

```js
// Fetch the widget data and adapt it based on its type...
var result = lm.charts.fromWidgetData(await lm.getWidgetData(1234));
// Draw a pie chart when the adapter returns slices...
if (result.kind === "slices") await lm.charts.pieChart("chart", result);
```

</details>

<details>
<summary><strong><code>lm.charts.toCategories(source, stat, opts)</code></strong></summary>

Builds bar chart categories with one per series, using a statistic: `avg` (default), `max`, `min` or `last`. `opts.limit` keeps the top N. `opts.order` is `desc` (default), `asc` or `none`. If `source` is an array of items, it is converted with `toSlices` and sorted.

```js
// Keep the five series with the highest peak values...
var busiest = lm.charts.toCategories(series, "max", { limit: 5 });
```

</details>

<details>
<summary><strong><code>lm.charts.toSlices(items, mapping)</code></strong></summary>

Builds `{ id, name, value, color }` items from any list, skipping items without a numeric value. By default it reads the name from `label`, `legend`, `name` or `displayName`, and the value from `value`, `count` or `total`. `mapping` can give field names or functions for `id`, `label`, `value` and `color`.

```js
// Fetch uncleared alerts with their severity...
var alerts = await lm.getAlerts({ filter: { cleared: false }, fields: "id,severity" });
// Create a tally keyed by severity...
var counts = {};
// Count each alert toward its severity bucket...
alerts.forEach(function (a) { counts[a.severity] = (counts[a.severity] || 0) + 1; });
// Turn the tally into one chart slice per severity...
var slices = lm.charts.toSlices(Object.keys(counts).map(function (s) { return { severity: s, count: counts[s] }; }), {
	// Translate each severity code into a readable label...
	label: function (i) { return { 2: "Warning", 3: "Error", 4: "Critical" }[i.severity] || "Info"; },
	// Use the LogicMonitor severity color, with gray as a fallback...
	color: function (i) { return lm.getStatusColor(i.severity, "#999"); }
});
// Draw the resulting slices as a pie chart...
await lm.charts.pieChart("chart", slices);
```

</details>

#### Value formatting

<details>
<summary><strong><code>lm.charts.formatValue(value, unit, decimals)</code></strong></summary>

Formats a number the way chart tooltips show it: SI prefixes from 1000 up, at most 2 decimals (1 from 100 up), and the unit, if any. `decimals` lowers that limit (gauge scale labels use 1). Missing values ("No Data", NaN, empty) become "-".

```js
lm.charts.formatValue(18153745.2064, "bps");   // "18.15 Mbps"
lm.charts.formatValue(46089638.4);             // "46.09M"
lm.charts.formatValue(45.678, "%");            // "45.68%"
lm.charts.formatValue(15129834.2, "", 1);      // "15.1M"
```

</details>

#### Renderers

Every renderer takes `(container, data, opts)`, where `container` is an element or element id, and resolves to a handle:

| Handle member | Description |
| --- | --- |
| `engine` | `"highcharts"` or `"echarts"`: which engine drew the chart. |
| `chart` | That engine's chart object (a Highcharts `Chart` or an ECharts instance), for calling its API directly. It stays the same across updates and is `null` after `destroy`. |
| `update(data)` | Redraws the chart with new data, replacing the previous series. Returns the handle. |
| `refreshEvery(ms, loadData, opts)` | Calls `loadData` every `ms` milliseconds and updates the chart with what it returns. See [Refreshing charts](#refreshing-charts). |
| `destroy()` | Removes the chart, stops watching the container's size and stops any `refreshEvery` timer. |

Common options:

| Option | Description |
| --- | --- |
| `engine` | `auto`, `highcharts` or `echarts` for this chart (see `lm.charts.configure`). |
| `colors` | The palette for this chart (default `lm.charts.palette()`). |
| `unit` | The unit shown with tooltip values, such as `"bps"`. Time charts default to the graph's unit. |
| `highcharts` | A Highcharts config merged over the generated one when Highcharts draws the chart. |
| `echarts` | An ECharts option merged over the generated one when ECharts draws the chart. |
| `theme` | ECharts only: a theme name, such as `"dark"`. |
| `renderer` | ECharts only: `canvas` (default) or `svg`. |
| `autoResize` | Set `false` to stop resizing the chart when its container changes size. |
| `loader` | Options passed to `loadECharts`. |

In both override options, objects merge and arrays such as `series` replace the generated ones. Give both when you need the same change whichever engine draws the chart. Any placeholder text in the container (such as "Loading...") is cleared when the chart is drawn, and drawing a new chart into a container that already holds one destroys the old chart's handle.

Tooltip values are formatted with `lm.charts.formatValue` (for example "18.15 Mbps"), and ECharts value axes use the same short labels as Highcharts ("50M"). The Highcharts tooltip uses a `pointFormatter` function, which takes precedence over `pointFormat`. To use your own `pointFormat`, also set `pointFormatter: null` in the `highcharts` override.

The Highcharts exporting menu (full screen, print, download) is off, because on LogicMonitor dashboards its items show without text and the widget toolbar already offers full screen. Turn it back on with `highcharts: { exporting: { enabled: true } }`.

Charts that are still drawn when the widget's page unloads (for example when the dashboard reloads the widget) are destroyed automatically. With Highcharts, that removes them from the dashboard page's Highcharts.

##### Refreshing charts

The dashboard's refresh interval doesn't redraw Text widgets, so a chart keeps its first data until the widget reloads. To keep it current, give the handle a function that loads fresh data:

```js
// Load the initial series and draw the chart...
var chart = await lm.charts.timeChart("chart", await loadSeries());
// Fetch fresh data and update the chart once a minute...
var refresh = chart.refreshEvery(60000, loadSeries, {
	// Show any refresh error next to the chart...
	onError: function (e) { document.getElementById("status").textContent = "Error: " + e.message; }
});
```

`loadData` may return the data or a promise of it, and the chart is updated with the result. Return `undefined` to skip an update, for example when nothing is selected. To update other charts from the same fetch, call their `update` inside `loadData` before returning. [graph-widget.html](examples/graph-widget.html) shows this, reloading a time chart and a bar chart of averages every minute.

- `ms` defaults to 60000 (one minute). Intervals under 5000 are raised to 5000.
- The next load is scheduled when the previous one finishes, so loads never overlap.
- While the page is hidden (for example in a background tab), loads wait. A load that came due while the page was hidden runs as soon as it's visible again.
- If `loadData` throws or rejects, the error goes to `opts.onError` (or `lm.error` when there's none), and the timer keeps running.
- It returns `{ stop(), refreshNow() }`. `refreshNow()` loads at once and restarts the interval; while a load is running, it returns that load's promise instead of starting another.
- Calling `refreshEvery` again replaces the previous timer. `destroy()`, drawing a new chart into the same container and unloading the page all stop it, and a load that finishes after that is ignored.

<details>
<summary><strong><code>lm.charts.timeChart(container, series, opts)</code> (async)</strong></summary>

Draws a time series chart from normalized series. Lines keep their LogicMonitor colors (or the portal's palette), area and stack lines are filled, stack lines are stacked, missing values show as gaps, times show in the browser's time zone, and the value axis shows the graph's unit. The legend toggles series. With Highcharts you drag across the chart to zoom into a time range. With ECharts you use the zoom slider, or hold Option (Alt on Windows) while turning the mouse wheel; a plain wheel turn scrolls the page. Extra options: `type` (`line` or `bar`), `area` (fill every series), `title` (value axis title), `zoom` (`false` turns zooming off) and `wheelZoom` (the ECharts wheel-zoom key: `"alt"` by default, `"ctrl"`, `"shift"`, `true` to zoom on every wheel turn, or `false` for the slider only).

```js
// Draw a time chart with engine-specific title options...
var chart = await lm.charts.timeChart("chart", series, {
	// Set the title when Highcharts renders the chart...
	highcharts: { title: { text: series.title } },
	// Set the same title when ECharts renders it...
	echarts: { title: { text: series.title } }
});
// Replace the chart data with a newer graph response...
chart.update(lm.charts.fromGraphData(newerGraph));
```

</details>

<details>
<summary><strong><code>lm.charts.pieChart(container, slices, opts)</code> (async)</strong></summary>

Draws a pie chart from slices (`toSlices`, or `fromWidgetData`'s `{ slices }` result), using each slice's color. Extra options: `donut` (`true` for a ring) and `name` (series name shown in the Highcharts tooltip).

```js
// Draw a donut with a single green slice representing 40 Up items...
await lm.charts.pieChart("chart", [{ id: "up", name: "Up", value: 40, color: lm.getStatusColor("cleared") }], { donut: true });
```

</details>

<details>
<summary><strong><code>lm.charts.barChart(container, categories, opts)</code> (async)</strong></summary>

Draws a bar chart from categories (`toCategories`, or `fromWidgetData`'s `{ categories }` result). Each bar uses its category's color, so status colors work per bar. Extra options: `name` (series name, default "Value"), `color` (one color for every bar) and `horizontal` (`true` for horizontal bars).

```js
// Show the average for each series as a horizontal bar...
await lm.charts.barChart("chart", lm.charts.toCategories(series, "avg"), { name: "Average", horizontal: true });
```

</details>

<details>
<summary><strong><code>lm.charts.networkChart(container, network, opts)</code> (async)</strong></summary>

Draws a network diagram from `{ nodes, links }`. Nodes can be dragged. Highcharts draws it only when the portal's copy includes the `networkgraph` module; otherwise `auto` uses ECharts, where the diagram can also be panned by dragging the background and zoomed by holding Option (Alt on Windows) while turning the mouse wheel; a plain wheel turn scrolls the page. `wheelZoom` works as it does for `timeChart`.

- **Nodes:** `{ id, label or name, color, status, radius }`. Each node is colored by `color`, then by `status` (any value `lm.getStatusColor` accepts), then gray.
- **Links:** `{ id, from, to, label, color }`.

Extra option for ECharts: `layout` (`force`, the default, or `circular`).

```js
// Draw a network with two connected nodes...
await lm.charts.networkChart("chart", {
	// Mark the core node as critical and leave the edge node at its default status...
	nodes: [{ id: "core", status: "critical" }, { id: "edge1" }],
	// Connect the two nodes with a link labeled uplink...
	links: [{ from: "core", to: "edge1", label: "uplink" }]
});
```

</details>

<details>
<summary><strong><code>lm.charts.gaugeChart(container, gauge, opts)</code> (async)</strong></summary>

Draws a speedometer: a half circle with colored bands, a needle, and the value and name below it. `gauge` is a value, or `{ value, name, min, max }`. Highcharts draws it only when the portal's copy includes the `gauge` series type (from `highcharts-more`); otherwise `auto` uses ECharts.

- **Scale:** from the gauge object's `min` and `max`, then the `min` and `max` options, then 0 to 100. The needle stops at the ends of the scale, while the label shows the actual value. A missing value shows "-" with the needle at the minimum.
- **Bands:** the `bands` option, `[{ from, to, color }]`. By default the scale is green to 60%, yellow to 80% and red to the end. `bands: false` draws none. Parts of the scale without a band are gray.

Extra options: `unit` (for the value and tooltip, such as `"%"`) and `name` (used when the gauge object has none). A name wider than the chart is cut off with an ellipsis (the tooltip shows it whole); the renderer measures the container each time the gauge is drawn or updated.

```js
// Start the speedometer at 72.4 for CPU Busy...
var gauge = await lm.charts.gaugeChart("chart", { value: 72.4, name: "CPU Busy" }, {
	// Format the reading as a percentage...
	unit: "%",
	// Color the low and high ranges, leaving the middle as the default track...
	bands: [{ from: 0, to: 70, color: "#55BF3B" }, { from: 90, to: 100, color: "#DF5353" }]
});
// Move the needle to the new reading without replacing the chart...
gauge.update({ value: 81.2, name: "CPU Busy" });
```

</details>

#### Config and option builders

These take the same `(data, opts)` arguments as the renderers and return what a renderer would draw, so you can adjust it and draw the chart yourself:

- **Highcharts configs:** `lm.charts.timeChartConfig`, `pieChartConfig`, `barChartConfig`, `networkChartConfig` and `gaugeChartConfig`.
- **ECharts options:** `lm.charts.timeChartOption`, `pieChartOption`, `barChartOption`, `networkChartOption` and `gaugeChartOption`.

```js
// Get the native Highcharts API...
var H = lm.charts.highcharts();
// Build the options the SDK would use for a time chart...
var config = lm.charts.timeChartConfig(series);
// Draw the series as smooth splines...
config.series.forEach(function (s) { s.type = "spline"; });
// Render the modified options directly when Highcharts is available...
if (H) H.chart(document.getElementById("chart"), config);
```

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Nothing happens, or the script never seems to run | The **Allow Scripts in Dashboard Text Widgets** setting is off. Enable it in your portal's Settings > Security section. |
| `document.getElementById` returns `null` | Either the script ran before the widget's elements existed (wrap your code in `lm.context.onReady`), or LogicMonitor's editor stripped an empty element when the widget was saved (give placeholder elements some content). |
| Styles you added do not apply | Your widget runs inside an iframe, and CSS does not cross the iframe boundary. Use `lm.context.injectStyle` for content your widget renders, and `lm.context.injectParentStyle` only for the widget card and other parent page elements. LogicMonitor's own text widget styles (such as `.fr-view table`) may need a more specific selector or `!important`. |
| `lm.context` helpers return `null`, `''` or `false` | The parent page is not reachable (the widget is running outside a dashboard, or the iframe is not same-origin with the portal). Check `lm.context.isEmbedded()`. |
| `401` or `403` errors | With integrated authentication the SDK uses your own permissions, so the logged-in user may lack access. With a bearer token or LMv1 credentials, check the token's role permissions. Add `logLevel: "debug"` to `lm.configure` to see more detail. |
| `Invalid verb: DELETE` | `DELETE` is intentionally not enabled in the SDK. |
| `Could not load ECharts` | Every script source failed, usually because the portal's Content Security Policy or your network blocks `cdn.jsdelivr.net`. Host `echarts.min.js` somewhere allowed and pass it as `src` to `lm.charts.configure`. |
| Charts use ECharts instead of Highcharts | The portal's Highcharts can't be reached: the widget isn't on a dashboard, or the parent page isn't same-origin. Check `lm.charts.highcharts()` and `lm.context.isEmbedded()`, or run the chart data probe. |
| Some charts draw with ECharts on a dashboard | The portal's Highcharts build lacks a series type that chart needs (such as `area` for graphs with filled lines, or `networkgraph`), so `auto` falls back for that chart. The probe lists the available series types. Set `logLevel: "debug"` to see the reason in the console. |
| A chart container stays empty | The container has no height. Give it one, for example `style="height: 300px;"`. |
| `lm.charts` is undefined | `lm-charts.js` must be loaded after `lm-sdk.js`. |
| Log messages never reach LM Logs | Forwarding is off by default. Set `logs.enabled` and a `logs.resourceId` that matches a monitored resource. The ingest endpoint needs bearer or LMv1 credentials and might not accept integrated authentication. |
