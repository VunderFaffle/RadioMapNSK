var mode = document.body.id;
var box = document.getElementById("msg");
var colors = ["#5b566f", "#8a4b24", "#4c6b25", "#63478b"];

function color(freq) {
    if (freq === "102") return "#ac5933";
    if (freq === "103.2") return "#2c6b83";
    return colors[Math.round(Number(freq) * 1000) % colors.length];
}

function number(freq) {
    return (freq.includes(".") ? freq : freq + ".0").replace(".", ",");
}

async function api(options) {
    var response = await fetch("/api/points", options);
    var data = await response.json();
    if (!response.ok) throw Error(data.message);
    return data;
}

function zones(rows) {
    var result = new Map();
    for (var p of rows) {
        if (!result.has(p[2])) result.set(p[2], []);
        result.get(p[2]).push(p);
    }
    return Array.from(result);
}

function stationNames(points) {
    return Array.from(new Set(points.map(function (p) { return p[3]; }).filter(Boolean))).join(", ");
}

function popup(label, station, coords) {
    var el = document.createElement("div");
    el.textContent = station ? station + " · " + label : label;
    if (coords) el.append(document.createElement("br"), coords);
    return el;
}

function hull(list) {
    var pts = list.map(function (p) { return [p[0], p[1]]; });
    pts.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
    pts = pts.filter(function (p, i) { return !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]; });
    function half(points) {
        var edge = [];
        for (var p of points) {
            while (edge.length > 1) {
                var a = edge[edge.length - 2], b = edge[edge.length - 1];
                if ((b[1] - a[1]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[1] - a[1]) > 0) break;
                edge.pop();
            }
            edge.push(p);
        }
        return edge.slice(0, -1);
    }
    return pts.length < 3 ? pts : half(pts).concat(half(pts.reverse()));
}

function mapLink(freq, text) {
    var link = document.createElement("a");
    link.href = "index.html?mhz=" + encodeURIComponent(freq);
    link.textContent = text;
    return link;
}

function swatch(freq) {
    var label = document.createElement("span");
    label.className = "swatch";
    label.style.backgroundColor = color(freq);
    return label;
}

if (mode === "map-page" && typeof L !== "undefined") {
    var map = L.map("map").setView([55.03, 82.92], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    var group = L.featureGroup().addTo(map);
    var picked = new URLSearchParams(location.search).get("mhz");
    document.getElementById("filter").hidden = !picked;
    var legend = document.getElementById("legend");
    var rows = [];
    var fitted = false;
    var last = "";

    function renderMap() {
        group.clearLayers();
        legend.textContent = "";
        var visible = zones(rows);
        var shown = 0;
        for (var zone of visible) {
            var freq = zone[0], points = zone[1];
            var names = stationNames(points);
            var item = document.createElement("li");
            item.append(swatch(freq), mapLink(freq, number(freq) + " МГц" + (names ? " — " + names : "")));
            legend.appendChild(item);
            if (picked && picked !== freq) continue;

            shown++;
            var options = { color: color(freq), weight: 2, fillOpacity: 0.18 };
            var border = hull(points);
            var label = number(freq) + " МГц";
            if (border.length >= 3) L.polygon(border, options).addTo(group).bindPopup(popup(label, names));
            if (border.length === 2) L.polyline(border, options).addTo(group).bindPopup(popup(label, names));
            for (var point of points) {
                L.circleMarker([point[0], point[1]], {color: options.color, weight: 2, radius: 5, fillOpacity: 0.45})
                    .addTo(group).bindPopup(popup(label, point[3], point[0] + ", " + point[1]));
            }
        }
        if (!fitted && group.getLayers().length) {
            map.fitBounds(group.getBounds(), { maxZoom: 14, padding: [24, 24] });
            fitted = true;
        }
        box.textContent = shown ? "Частот на карте: " + shown : "Нет точек для текущего фильтра.";
    }
    async function updateMap() {
        try {
            rows = await api();
            var key = JSON.stringify(rows);
            if (key !== last) {
                last = key;
                renderMap();
            }
        } catch (error) {
            last = "";
            box.textContent = "Не получилось загрузить точки.";
        }
    }
    updateMap();
    setInterval(updateMap, 10000);
}

if (mode === "map-page" && typeof L === "undefined") {
    box.textContent = "Карта не загрузилась. Проверь подключение к интернету.";
}

if (mode === "zone-page") {
    async function updateList() {
        try {
            var data = zones(await api());
            var body = document.getElementById("zone-rows");
            body.textContent = "";
            for (var zone of data) {
                var freq = zone[0], points = zone[1];
                var row = body.insertRow();
                row.insertCell().append(swatch(freq), number(freq));
                row.insertCell().textContent = stationNames(points) || "—";
                row.insertCell().textContent = points.length;
                var size = hull(points).length;
                row.insertCell().textContent = size < 2 ? "Точка" : size === 2 ? "Линия" : "Полигон";
                row.insertCell().appendChild(mapLink(freq, "Открыть"));
            }
            box.textContent = data.length ? "" : "Зон пока нет.";
        } catch (error) {
            box.textContent = "Не получилось загрузить зоны.";
        }
    }
    updateList();
    setInterval(updateList, 10000);
}

if (mode === "add-page") {
    var form = document.getElementById("point");
    form.onsubmit = async function (event) {
        event.preventDefault();
        form.elements.send.disabled = true;
        try {
            var data = await api({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            box.textContent = data.message;
            form.reset();
        } catch (error) {
            box.textContent = error.message;
        } finally {
            form.elements.send.disabled = false;
        }
    };
}
