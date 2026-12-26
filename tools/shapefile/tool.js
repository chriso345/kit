import {
	computeBounds,
	parseDbf,
	parsePrjName,
	parseShapefile,
} from "./shapefile.js";

const POINT_TYPES = new Set([1, 11, 21]);
const MULTIPOINT_TYPES = new Set([8, 18, 28]);
const POLYGON_TYPES = new Set([5, 15, 25]);

function escapeHtml(s) {
	return String(s)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

const VIEW = { width: 650, height: 390, padding: 44 };

// Well-known datum names as written in .prj files.
function projectionName(name) {
	if (/^GCS WGS[ _]?(19)?84$|^WGS[ _]?84$/i.test(name)) return "WGS 84";
	return name;
}

// Keep the number of decimals the .dbf declares (48.0, not 48).
function cell(value, field) {
	if (typeof value === "number" && field.decimalCount)
		return value.toFixed(field.decimalCount);
	return value ?? "";
}

function buildSvg(shapefile) {
	const { width, height, padding } = VIEW;
	const bbox = computeBounds(shapefile);
	const spanX = bbox.xmax - bbox.xmin || 1;
	const spanY = bbox.ymax - bbox.ymin || 1;
	const scale = Math.min(
		(width - padding * 2) / spanX,
		(height - padding * 2) / spanY,
	);
	const left = (width - spanX * scale) / 2;
	const bottom = (height - spanY * scale) / 2;
	const project = (pt) =>
		`${(left + (pt.x - bbox.xmin) * scale).toFixed(1)},${(height - bottom - (pt.y - bbox.ymin) * scale).toFixed(1)}`;

	const markup = shapefile.shapes
		.map((shape, i) => {
			if (shape.unsupported || shape.parts.length === 0) return "";
			if (
				POINT_TYPES.has(shape.shapeType) ||
				MULTIPOINT_TYPES.has(shape.shapeType)
			) {
				return shape.parts[0]
					.map((pt) => {
						const [x, y] = project(pt).split(",");
						return `<circle data-i="${i}" class="shape shape-point" cx="${x}" cy="${y}" r="5" />`;
					})
					.join("");
			}
			const polygon = POLYGON_TYPES.has(shape.shapeType);
			const d = shape.parts
				.filter((part) => part.length)
				.map((part) => `M${part.map(project).join("L")}${polygon ? "Z" : ""}`)
				.join("");
			return `<path data-i="${i}" class="shape ${polygon ? "shape-polygon" : "shape-line"}" fill-rule="evenodd" d="${d}" />`;
		})
		.join("");

	return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Map of the layer"><g>${markup}</g></svg>`;
}

// Twice the signed area: negative for clockwise (outer) rings in a shapefile.
function signedArea(ring) {
	return ring.reduce((sum, [x, y], i) => {
		const [nx, ny] = ring[(i + 1) % ring.length];
		return sum + x * ny - nx * y;
	}, 0);
}

function contains(ring, [x, y]) {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
			inside = !inside;
	}
	return inside;
}

function geometry(shape) {
	const parts = shape.parts
		.map((part) => part.map((p) => [p.x, p.y]))
		.filter((p) => p.length);
	if (!parts.length || shape.unsupported) return null;
	if (POINT_TYPES.has(shape.shapeType))
		return { type: "Point", coordinates: parts[0][0] };
	if (MULTIPOINT_TYPES.has(shape.shapeType))
		return { type: "MultiPoint", coordinates: parts[0] };
	if (!POLYGON_TYPES.has(shape.shapeType)) {
		return parts.length === 1
			? { type: "LineString", coordinates: parts[0] }
			: { type: "MultiLineString", coordinates: parts };
	}
	// GeoJSON wants counter-clockwise outer rings, each followed by its holes.
	const polygons = parts
		.filter((r) => signedArea(r) <= 0)
		.map((r) => [r.reverse()]);
	for (const hole of parts.filter((r) => !polygons.some((p) => p[0] === r))) {
		const owner = polygons.find((p) => contains(p[0], hole[0]));
		if (owner) owner.push(hole.reverse());
		else polygons.push([hole]);
	}
	return polygons.length === 1
		? { type: "Polygon", coordinates: polygons[0] }
		: { type: "MultiPolygon", coordinates: polygons };
}

let cleanup = () => {};

export async function mount(container) {
	container.innerHTML = `
		<div class="workspace shp">
			<section class="pane" id="drop">
				<h2 id="layer">No layer open</h2>
				<div class="shp-map">
					<div id="map" tabindex="0" aria-label="Map. Plus and minus zoom, 0 resets."></div>
					<p id="hint">Drop your files here</p>
				</div>
				<p class="pane-note error" id="error" role="status" hidden></p>
			</section>
			<aside class="pane">
				<h2>Attributes</h2>
				<div class="shp-table"><table class="data-table"><thead id="head"></thead><tbody id="body"></tbody></table></div>
				<p id="meta">Open a .shp file to see its attributes.</p>
			</aside>
		</div>
		<div class="actionbar">
			<button type="button" class="btn btn-primary" id="open-btn">Open files</button>
			<button type="button" class="btn" id="zoom-btn" disabled>Zoom to layer</button>
			<button type="button" class="btn" id="export-btn" disabled>Export GeoJSON</button>
			<input type="file" id="files" multiple accept=".shp,.dbf,.shx,.prj" hidden>
		</div>`;

	const $ = (id) => container.querySelector(`#${id}`);
	const map = $("map");
	const view = { scale: 1, x: 0, y: 0 };
	let layer = null;

	const applyView = () => {
		map
			.querySelector("g")
			?.setAttribute(
				"transform",
				`translate(${view.x} ${view.y}) scale(${view.scale})`,
			);
	};
	const resetView = () => {
		Object.assign(view, { scale: 1, x: 0, y: 0 });
		applyView();
	};
	// Pointer position in the SVG's own coordinates.
	const pointAt = (e) => {
		const svg = map.querySelector("svg");
		return new DOMPoint(e.clientX, e.clientY).matrixTransform(
			svg.getScreenCTM().inverse(),
		);
	};
	const zoomAt = (x, y, factor) => {
		const scale = Math.min(25, Math.max(1, view.scale * factor));
		const applied = scale / view.scale;
		view.x = x - (x - view.x) * applied;
		view.y = y - (y - view.y) * applied;
		view.scale = scale;
		applyView();
	};

	function select(index) {
		for (const el of container.querySelectorAll("[data-i]")) {
			const on = Number(el.dataset.i) === index;
			el.classList.toggle("is-selected", on);
			if (on && el.tagName === "TR") el.scrollIntoView({ block: "nearest" });
		}
	}

	function render() {
		const { shp, dbf, prj, name } = layer;
		$("layer").textContent = name;
		$("hint").hidden = true;
		map.innerHTML = buildSvg(shp);
		resetView();

		const columns = dbf?.fields.map((f) => f.name) ?? [];
		$("head").innerHTML = columns.length
			? `<tr>${columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`
			: "";
		$("body").innerHTML = (dbf?.records.slice(0, 500) ?? [])
			.map(
				(record, i) =>
					`<tr data-i="${i}" tabindex="0">${dbf.fields.map((f) => `<td>${escapeHtml(cell(record[f.name], f))}</td>`).join("")}</tr>`,
			)
			.join("");

		const n = shp.shapes.length;
		const kind = POLYGON_TYPES.has(shp.shapeType)
			? "polygon"
			: POINT_TYPES.has(shp.shapeType)
				? "point"
				: "feature";
		const notes = [
			`Projection: ${prj ?? "unknown"}. ${n} ${kind}${n === 1 ? "" : "s"}.`,
		];
		if (!dbf) notes.push("Add the .dbf file to see attributes.");
		else if (dbf.records.length > 500)
			notes.push("The table shows the first 500 rows.");
		$("meta").textContent = notes.join(" ");
		$("zoom-btn").disabled = false;
		$("export-btn").disabled = false;
	}

	async function open(fileList) {
		const files = Object.fromEntries(
			[...fileList].map((f) => [f.name.split(".").pop().toLowerCase(), f]),
		);
		$("error").hidden = true;
		try {
			// Sidecar files may be added after the .shp.
			if (!files.shp && !layer)
				throw new Error(
					"Choose a .shp file, with its .dbf and .prj if you have them.",
				);
			const next = files.shp
				? {
						name: files.shp.name.replace(/\.shp$/i, ""),
						shp: parseShapefile(await files.shp.arrayBuffer()),
					}
				: { ...layer };
			if (files.dbf) next.dbf = parseDbf(await files.dbf.arrayBuffer());
			if (files.prj) {
				const text = await files.prj.text();
				next.prj = projectionName(parsePrjName(text));
				next.projected = /^\s*PROJCS/i.test(text);
			}
			layer = next;
			render();
		} catch (err) {
			$("error").textContent = err.message;
			$("error").hidden = false;
		}
	}

	$("open-btn").addEventListener("click", () => $("files").click());
	$("files").addEventListener("change", async () => {
		await open($("files").files);
		$("files").value = "";
	});
	$("drop").addEventListener("dragover", (e) => e.preventDefault());
	$("drop").addEventListener("drop", (e) => {
		e.preventDefault();
		open(e.dataTransfer.files);
	});
	$("zoom-btn").addEventListener("click", resetView);
	$("export-btn").addEventListener("click", () => {
		const collection = {
			type: "FeatureCollection",
			features: layer.shp.shapes.map((shape, i) => ({
				type: "Feature",
				properties: layer.dbf?.records[i] ?? {},
				geometry: geometry(shape),
			})),
		};
		const url = URL.createObjectURL(
			new Blob([JSON.stringify(collection)], { type: "application/geo+json" }),
		);
		Object.assign(document.createElement("a"), {
			href: url,
			download: `${layer.name}.geojson`,
		}).click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		if (layer.projected) {
			$("meta").textContent =
				"Exported in the layer's own projected coordinates, not converted to WGS 84.";
		}
	});

	let drag = null;
	map.addEventListener(
		"wheel",
		(e) => {
			if (!layer) return;
			e.preventDefault();
			const p = pointAt(e);
			zoomAt(p.x, p.y, e.deltaY < 0 ? 1.15 : 1 / 1.15);
		},
		{ passive: false },
	);
	map.addEventListener("pointerdown", (e) => {
		if (!layer) return;
		drag = {
			start: pointAt(e),
			x: view.x,
			y: view.y,
			moved: false,
			target: e.target,
		};
		map.setPointerCapture(e.pointerId);
	});
	map.addEventListener("pointermove", (e) => {
		if (!drag) return;
		const p = pointAt(e);
		if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 3)
			drag.moved = true;
		view.x = drag.x + p.x - drag.start.x;
		view.y = drag.y + p.y - drag.start.y;
		applyView();
	});
	map.addEventListener("pointerup", () => {
		if (drag && !drag.moved && drag.target.dataset?.i)
			select(Number(drag.target.dataset.i));
		drag = null;
	});
	map.addEventListener("pointercancel", () => {
		drag = null;
	});
	map.addEventListener("keydown", (e) => {
		if (!layer) return;
		if (e.key === "+" || e.key === "=")
			zoomAt(VIEW.width / 2, VIEW.height / 2, 1.4);
		else if (e.key === "-") zoomAt(VIEW.width / 2, VIEW.height / 2, 1 / 1.4);
		else if (e.key === "0") resetView();
	});
	const pick = (e) => {
		const row = e.target.closest("tr");
		if (row) select(Number(row.dataset.i));
	};
	$("body").addEventListener("click", pick);
	$("body").addEventListener("keydown", (e) => {
		if (e.key === "Enter") pick(e);
	});

	cleanup = () => {
		layer = null;
	};
}

export async function unmount() {
	cleanup();
}
