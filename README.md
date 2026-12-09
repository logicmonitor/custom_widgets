## A collection of useful custom-scripted LogicMonitor dashboard widgets.

**NOTE:** While this work is provided for use by the LogicMonitor community, they were created as personal projects and are *not* officially supported by LogicMonitor.

- ### [Better Map Widget](#better-map-widget)
	- ["CDN" vs "Full" Version](#cdn-vs-full-version)
 	- [Prerequisites](#prerequisites)
  	- [Initial Configuration](#initial-configuration)
  	- [Usage](#usage)
  	- [Customizing Better Map Widget](#customizing-better-map-widget)
  	- [Weather Options](#weather-options)
  	- [Showing Connections between Locations](#showing-connections-between-locations)
	- [External Dependencies](#external-dependencies)
- ### [Dynamic Dashboard List](#dynamic-dashboard-list)
	- [Customizing Dynamic Dashboard List](#customizing-dynamic-dashboard-list)
- ### [Section Header Widget](#section-header)
- ### [Dashboard Themer Widget](#dashboard-themer)
- ### [LogicMonitor Custom Widget SDK](sdk/README.md)

---
# Better Map Widget

![Image](https://raw.githubusercontent.com/logicmonitor/custom_widgets/main/Sample%20Dashboards/Screenshots/Better_Map_Widget.png?raw=true)
[Download sample dashboard](Sample%20Dashboards/Better_Map_Widget.json) / [Widget source code](src/Better_Map_Widget-CDN.html)

A fully custom-made widget to overcome some limitations of LogicMonitor's core Map widget. The ideas behind it are:

- Support for 1,000+ pins on the map to accommodate larger environments
- Marker clustering to group adjacent pins together until zoomed in (along with a button to easily reset the zoom)
- Donut charts to represent the severities of clustered markers
- Quick & easy filtering by path and severities
- Layers for weather, earthquakes, hurricanes/tropical cyclones, wildfires (US & Australia), power outages (US), and river/lake flooding (US)
- More informative tips when clicking a marker, with the ability to include custom properties
- The ability to show colored lines representing status of connections between locations

### "CDN" vs "Full" Version

There are two different versions of the widget's source code:

- [Better_Map_Widget-CDN.html](src/Better_Map_Widget-CDN.html): *(strongly recommended)* Contains just the HTML necessary to run. The Javascript (which is what typically changes between versions) & CSS are loaded dynamically via CDN.
	- **Pros**: Requires far less manual updating - it's always up-to-date with what's published here.
	- **Cons**: Might not update in some circumstances if you need to embed it into a dashboard outside of LogicMonitor.
- [Better_Map_Widget-Full.html](src/Better_Map_Widget-Full.html): All the Javascript is directly embedded in the widget.
	- **Pros**: Will work in almost every circumstance if embedded into a webpage outside of your LogicMonitor.
	- **Cons**: Newer versions might no longer work due to size of the code. Requires manual effort to keep it updated with the latest updates published here.

### Prerequisites

- Groups, resources, or services with valid addresses set in the usual 'location' property (alternatively you can specify a custom location property via the 'MapLocationProperty' dashboard token).
- The 'Allow Scripts in Dashboard Text Widget' setting under **Settings / Security** must be enabled.
- If you want to show connections between locations and their status, load the [Set Better Map Widget Connections](LogicModules/Set_Better_Map_Widget_Connections.json) PropertySource into your portal.
- As a best practice, it is recommended to create a LogicMonitor API credential (either LMv1 or bearer token) with only read-only permissions. Those credentials can be passed to the widget either via dashboard tokens (see below) or hard-coded into the appropriate placeholders near the top of the script.

### Initial Configuration

1. Create a new Text widget on your dashboard.
2. Set the widget's Refresh Frequency to the maximum available (15 minutes). The widget's code automatically refreshes data via API calls, so we don't need to rely on LogicMonitor to refresh the widget itself.
3. On the Text widget's edit dialog, click the "Code View" button (looks like "< >"), paste in the HTML source code of either [Better_Map_Widget-CDN.html](src/Better_Map_Widget-CDN.html) (recommended) or [Better_Map_Widget-Full.html](src/Better_Map_Widget-Full.html), then save the widget.
4. Add optional dashboard tokens to modify defaults for the widget as desired. A list of token options is provided below. These can also be hard-coded into the widget in a section at the top of the source code.

*... alternatively...*
1. [Download sample dashboard](Sample%20Dashboards/Better_Map_Widget.json) to your workstation.
2. In LogicMonitor go to the Dashboards section.
3. Click the "+" button then choose "Import from file".
4. Upload the sample dashboard you downloaded in step 1.
5. Modify any of the defaults to suite your needs. You can then also easily close the map widget to any other dashboard as needed.

### Usage

_**Note:** Due to some changes in Google Maps, if you don't see the map right away please refresh the page. That resolves the majority of issues._

Clicking on a marker cluster will display more info about that group, including the option to zoom in to see the clustered markers. To quickly reset the zoom, just click the bottom button in the upper-left corner of the map (the one with the 4 arrows).

By default the map will auto-refresh every 2 minutes, though that's configurable by changing the 'statusUpdateIntervalMinutes' variable near the top of the script.

Note that by default the zoom level of the map will _not_ auto-reset on refreshes to ensure that all markers are visible. Enabling that feature can be very useful when filtering on specific severities and new matching items appear, especially when displayed on overhead monitors.

Visibility of the toolbar along the top of the widget can be toggled using the button in the upper-left corner of the map.
<br>

### Widget Interface

![Image](https://raw.githubusercontent.com/logicmonitor/custom_widgets/main/Sample%20Dashboards/Screenshots/Better_Map_Widget_interface.png?raw=true)

The image above provides an overview for most of the widget controls. Selections you choose in the toolbar are persisted between sessions (using a browser cookie). If you ever want to reset a widget back to its defaults, click the gear icon in the widget's toolbar to see the additional configuration options, then click the recycle icon.

### Customizing Better Map Widget

Behavior of the widget can be customized using the following optional dashboard tokens:

- **MapSourceType**: Whether to map "`groups`", "`resources`", "`services`", or "`instances`". Default is "`groups`". This sets which of the toolbar's map type options is selected on load. Users can switch between them at any time and their choice is remembered per widget until the "Clear cache" button is used. "`instances`" is only available when **MapInstanceDatasource** is set.
- **MapInstanceDatasource**: The name of a DataSource whose instances can be plotted. When set, an "instances" option is added to the toolbar and each instance is placed using the **MapLocationProperty** value set on that instance (the Group filter limits which resources' instances are checked).
- **MapLocationProperty**: The property to use for the location of the items on the map. Default is "`location`".
- **MapGroupPathFilter**: Allows setting a default group path to start. Default is "`\*`".
- **MapShowWeather**: If weather should be shown by default. Options are "`global`", "`nexrad`", "`xweather`" or "`openweather`". Default is "`global`". (see below for more info about weather options)
- **MapOverlayOption**: Which optional overlay to default to when weather is shown. Options are:
	- **`none`**: Shows weather with no additional overlay (no earthquakes, hurricanes, wildfires, power outages, or flooding).
	- **`earthquakes`** _(the default)_: Displays significant earthquakes. By default it shows quakes from the past 7 days and the icons fade based on age. There's an option to instead show quakes from the past 24 hours, which case the icon's boldness indicates the earthquake's magnitude. Clicking an earthquake's icon display more details.
	- **`hurricanes`**: Plots active tropical cyclones worldwide using ArcGIS tracks and uncertainty cones. For Atlantic, eastern/central Pacific, and Guam-area western Pacific storms, current markers and info windows use equally recent or newer advisories from the National Weather Service API (NHC, Central Pacific Hurricane Center, and NWS Guam), including intermediate advisories and tropical cyclone updates. ArcGIS remains the fallback when no newer advisory is available. Current reports are checked on the normal weather refresh; the advisory list is cached for two minutes.
 	- **`wildfires`**: Displays active wildfires in the US and Australia. Clicking a wildfire displays additional info.
  	- **`us-poweroutages`** (or just "`outages`" for short): Color-codes US counties by current number of customers without power (darker colors = higher % of customers affected). Clicking a county displays more info.
  	- **`lightning`** _(experimental)_: Plots lightning strikes in real time using data from [Blitzortung.org](https://www.blitzortung.org) websocket feed. Strikes fade over 5 minutes, only strikes in view are drawn (up to 500), and clicking a strike shows how long ago it happened (updating live), when, and the nearest town. The data is for non-commercial use and carries no guarantees.
  	- **`us-flooding`**: Plots blue dots for areas with active US flood alerts. Clicking a dot displays more details about the flooding.
- **HideMapOptions**: If "`true`" then will hide the options bar by default. Default is "`false`".
- **ShowMapSidebar**: If "`true`" then will show the sidebar by default. Default is "`false`".
- **MapIgnoreCleared**: If "`true`" then will only show items currently alerting (useful for maps with thousands of markers). Default is "`false`".
- **MapIgnoreWarnings**: If "`true`" then won't show items in "Warning" status. Default is "`false`".
- **MapIgnoreErrors**: If "`true`" then won't show items in "Error" status. Default is "`false`".
- **MapIgnoreCriticals**: If "`true`" then won't show items in "Critical" status. Default is "`false`".
- **MapIgnoreSDT**: If "`true`" then won't show items in "SDT" status. Default is "`false`".
- **MapOnlyShowConnectedItems**: If "`true`" then will only show items that participate in active map connections. Default is "`false`".
- **MapShowConnectingLines**: If "`false`" then will hide status lines between connected endpoints. Default is "`true`".
- **AutoResetMapOnRefresh**: If "`true`" then the map will automatically zoom to encompass all items on timed or forced data refreshes. Default is "`false`".
- **MapDisableClustering**: If "`true`" then clustering of adjacent markers on the map will be disabled. Might be desirable if showing connections between locations since clustering might hide markers at certain zoom levels. Default is "`false`".
- **MapDisplayProperties**: An optional comma-delimited list of custom properties to show when viewing a group's/resource's details.
- **MapStyle**: Allows one of the following available map style options: "`silver`", "`standard`", "`dark`", "`aubergine`", "`satellite`", "`satellite-light`", or "`silverblue`". Default is "`silverblue`".
- **MapMarkerStyle**: Whether to use "`pins`" or "`circles`" as the style of markers for items on the map. Legacy values "`default`", "`dot`", and "`dots`" are also accepted. Default is "`pins`".
- **MapShowRoadLabels**: If "`true`" then road labels will be shown on the map. Default is "`false`".
- **apiBearerToken**, or **apiID** + **apiKey**: Optional LogicMonitor API bearer token or API ID & key to use for the widget (primarily useful if embedding the widget outside of an LM dashboard). If not specified then the widget will use integrated portal authentication.
- **XweatherAPIID** & **XweatherAPIKey**: Optional Xweather API ID & key to enable showing Xweather weather data (requires API ID & key available from [https://www.xweather.com/weather-api](https://www.xweather.com/weather-api). Xweather is offers a great deal of optional details such as lightning strikes, hail, wind gusts, etc. Many personal weather stations such as Ecowitt provide free Xweather API access if you feed them your weather data.
- **MapConnectionCurvature**: Screen-pixel offset used to separate parallel connection lines between the same endpoints. Set to 0 for straight lines. Default is 18.
- **MapUseGeodesicLines**: If "`false`" then connection lines are drawn as straight Mercator lines instead of great circles. Default is "`true`".

#### Configure defaults

Instead of editing dashboard tokens by hand, you can click the gear icon in the toolbar and then **Configure defaults**. The dialog lists every token above except the credentials (API bearer token, API ID/key, Xweather and OpenWeather keys), with the current value selected and the built-in default marked "(default)".

Saving the dialog stores your choices as a personal preference for that widget (using a browser cookie). Checking the **Apply for everyone** checkbox next to an option also adds or updates the matching token on the current dashboard. This uses the same authentication as the rest of the widget, so it requires permission to edit the dashboard; if you don't have it, the dialog says so and your personal preferences are still saved. Read-only API credentials cannot update tokens.

Click **Reload to apply** after saving to reload the dashboard and make the changes take effect.

### Weather Options

The widget has the ability to overlay real-time weather from various sources on the map. Weather can have significant impact on your operations - not just to infrastructure but to employees, customers, partners, and more!

While there are many sources of real-time weather available on the Internet, most _free_ sources are country-specific - such as NEXRAD radar made available by the US National Oceanic & Atmospheric Administration (NOAA). Let me know if there's a specific country's radar source you'd like added. The default global option I've been using is from [RainViewer](https://www.rainviewer.com/), but they've [recently announced](https://www.rainviewer.com/blog/weather-radar-apis-2025-overview.html) that they're significantly scaling back their API. As such I've started making more options available.

Below are details on the radar options available within the widget:

- **Global Radar** (current default) - free global weather radar sourced from [RainViewer](https://www.rainviewer.com/). Automatically updates every 10-15 minutes. **Note:** With recent changes that RainViewer has made, the radar data doesn't support lower zoom levels and will disappear fairly quickly as you zoom in.
- **US NEXRAD Radar** (US-specific) - very detailed radar data provided for free by the government-run NOAA. Updates approx. every 5 minutes.
- **Xweather Global Radar** - [Xweather](https://www.xweather.com/weather-api) provides a large variety of very detailed weather information such as radar, lightning, storm cells, and more. It does require an API key, however. If you have a personal weather station - such as one from Ecowitt, Aeris Weather, Ambient Weather, Davis Weather, etc. - Xweather provides a level of free API access when you feed your station's weather data to their platform.
- **OpenWeather Global Radar** - [OpenWeather](https://openweathermap.org/) provides a similarly large list of weather information but also requires an API key. At time of this writing, they offer 1,000 API calls/day for free for their newer, more capable API. By default I use an older API method that doesn't provide as much radar detail but supports more calls/day.

### Showing Connections between Locations

Better Map Widget allows a way to represent connectivity between locations. Currently this only supports alert status of instances of the "SNMP_Network_Interfaces" datasource, any datasource with "VPN" in the name, and LM Uptime instances.

To configure:
1. Be sure you've loaded the required PropertySource - [Set Better Map Widget Connections](https://github.com/logicmonitor/custom_widgets/blob/main/LogicModules/Set_Better_Map_Widget_Connections.json) - mentioned in the [Prerequisites](#prerequisites) section above.
2. Go to the specific instance of one of either the 'SNMP_Network_Interfaces' datasource, a datasource with "VPN" in its name, or an LM Uptime ping/web check and add an instance-level property called **`custom_map_connection`**. The value should be in the following format: **{Connection Title} > {Hostname/IP or display name of the connected resource}**

For example: Setting a `custom_map_connection` instance-level property with a value of `London WAN > 192.168.1.10` on a network interface would show a line titled "London WAN" connecting that resource to the resource monitored as 192.168.1.10. The line's color and tooltip will indicate the current alert status of that interface. The PropertySource automatically configures those instance-level properties as resource-level properties, along with other necessary data for the widget to use.

### External Dependencies

Below is a domain list for external APIs used by Better Map Widget for various data:

- `cdn.jsdelivr.net` — CDN location for widget assets such as JavaScript, CSS, and bundled JSON
- `maps.googleapis.com` — Google Maps JavaScript API
- `api.rainviewer.com` — radar metadata
- `mesonet.agron.iastate.edu` — NEXRAD weather tiles
- `tile.openweathermap.org` — OpenWeather radar tiles
- `maps.aerisapi.com` — Xweather radar tiles
- `earthquake.usgs.gov` — earthquake GeoJSON data
- `api.weather.gov` — current tropical cyclone advisories (NHC, Central Pacific Hurricane Center, and NWS Guam) for position, intensity, and movement
- `www.gdacs.org` — tropical cyclone descriptions, alert metadata, and report links
- `api.waterdata.usgs.gov` — US flooding data
- `services9.arcgis.com` — active tropical cyclone geometry/intensity and US wildfire data
- `services-ap1.arcgis.com` — Australian bushfire data
- `openenergyhub.ornl.gov` — US power-outage data
- `data.usatoday.com` — fallback data for county power meter totals
- `api.allorigins.win` — CORS proxy fallback
- `api.codetabs.com` — secondary CORS proxy fallback
- `raw.githubusercontent.com` — county GeoJSON data
- `*.blitzortung.org` (websocket, `wss://ws1.blitzortung.org/` and fallbacks) — live lightning strikes

---
# Dynamic Dashboard List

![Image](Sample%20Dashboards/Screenshots/Dynamic_Dashboard_List.png?raw=true)
[Download sample dashboard](Sample%20Dashboards/Dynamic_Dashboard_List.json) / [Widget source code](src/Dashboard_Themer_Widget.html)

This script was created in response to a customer needing a quick way to drill-down from an overview dashboard to various specific dashboards. While straightforward to manually make a list in a text widget, we wanted a way to dynamically list dashboards as they were added or changed. To further enhance the functionality, if a 'defaultResourceGroup' token is set on a dashboard group then the script will fetch current alert status for that group (can be disabled via the 'fetchGroupAlertStatus' variable in the script if API limits are an issue).

To use this, just add a Text widget to your dashboard and in the widget's configuration screen click the "source" view then paste in this code. You can also just clone this widget to another dashboard on the same portal.

### Customizing Dynamic Dashboard List

Behavior of the widget can be customized using the following optional dashboard tokens:

- **ShowFullDashboardPath**: Show the dashboard group's full path vs it's short name. Default: true.
- **defaultDashboardGroup**: (optional) The "parent" dashboard group you want to list dashboards under. If not set then the script will default to showing all dashboard groups.
- **DashboardsToExclude**: (optional) A regular expression to filter any dashboards you DON'T want listed. Example: .\*[Tt]+emplate.\*

---
# Section Header

![Image](Sample%20Dashboards/Screenshots/Header_Widget.png?raw=true)
[Widget source code](src/Dashboard_Header_Widget.html)

A "header" widget type to help separate vertical sections of a LogicMonitor dashboard. This version is built on the LogicMonitor Widget SDK (lm) and doubles as an example of the [Widget SDK's](sdk/README.md) styling and size-watching functions.

---
# Dashboard Themer

![Image](Sample%20Dashboards/Screenshots/Dashboard_Themer.gif?raw=true)
[Download sample dashboard](Sample%20Dashboards/Dashboard_Themer.json) / [Widget source code](src/Dynamic_Dashboard_List.html)

This one was created purely as a fun side project and may be rendered useless at any time by UI changes.

It works by dynamically changing a few of LogicMonitor's basic CSS classes to let you choose a background color. When you save it stores your choice in a dashboard token called 'BackgroundColor', or as a browser cookie for your own personal preference. 

Some other nice features of the widget:

- It has logic to change the color of labels & icons so they stay readable based on brightness of the background.
- Uses a subtle background gradient for a nicer effect.
- Changes to Big Number and SLA widget styles to ensure they're readable regardless of background color.
- Made graph tooltips slightly transparent so you can actually see the graph behind the tooltip. Also added a slight glow to the tooltip text so it stays readable.
