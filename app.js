import { TOOLS } from "./tools/registry.js";

const THEME_KEY = "kit-theme";
const themeToggle = document.getElementById("theme-toggle");

function applyTheme(theme) {
	document.documentElement.dataset.theme = theme;
	themeToggle.setAttribute(
		"aria-label",
		theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
	);
}

function currentTheme() {
	return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

applyTheme(currentTheme());

themeToggle.addEventListener("click", () => {
	const next = currentTheme() === "dark" ? "light" : "dark";
	localStorage.setItem(THEME_KEY, next);
	applyTheme(next);
});

const app = document.getElementById("app");
const allTools = document.getElementById("all-tools");
const footer = document.querySelector(".site-footer");

// Tags with a colour of their own, in menu order. Others are listed A-Z after.
const TAG_ACCENTS = {
	Convert: "yellow",
	Code: "red",
	Media: "lavender",
	Files: "green",
};
const MAX_CARD_TAGS = 3;
const SHOW_COUNT_ABOVE = 12;

const visibleTools = TOOLS.sort((a, b) => a.name.localeCompare(b.name));

let activeTool = null;
let routeToken = 0;
let query = "";
let activeTag = null;

function escapeHtml(s) {
	return String(s)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

const accentOf = (tag) => TAG_ACCENTS[tag] ?? "neutral";

function tagHtml(tag) {
	const dot = TAG_ACCENTS[tag]
		? `<i class="dot" data-accent="${TAG_ACCENTS[tag]}"></i>`
		: "";
	return `<span>${dot}${escapeHtml(tag)}</span>`;
}

function cardHtml(t) {
	const extra = t.tags.length - MAX_CARD_TAGS;
	return `
		<li>
			<a class="tool-card" href="#/${t.id}" data-accent="${accentOf(t.tags[0])}">
				<div class="tool-card__art">
					<span class="tool-icon" aria-hidden="true">${escapeHtml(t.icon)}</span>
					<span class="badge">v${escapeHtml(t.version)}</span>
				</div>
				<div class="tool-card__body">
					<h2 class="tool-card__name">${escapeHtml(t.name)}</h2>
					<p class="tool-card__desc">${escapeHtml(t.description)}</p>
					<div class="tool-card__tags">
						${t.tags.slice(0, MAX_CARD_TAGS).map(tagHtml).join("")}
						${extra > 0 ? `<span class="badge">+${extra}</span>` : ""}
					</div>
				</div>
			</a>
		</li>`;
}

function renderCards() {
	const q = query.trim().toLowerCase();
	const cards = visibleTools
		.filter(
			(t) =>
				(!activeTag || t.tags.includes(activeTag)) &&
				`${t.name} ${t.description} ${t.tags.join(" ")}`
					.toLowerCase()
					.includes(q),
		)
		.map(cardHtml)
		.join("");
	app.querySelector(".tool-grid").innerHTML =
		cards || '<li class="empty-state">No tools match your search.</li>';
}

function renderHome() {
	const used = new Set(visibleTools.flatMap((t) => t.tags));
	const tags = [
		...Object.keys(TAG_ACCENTS).filter((t) => used.has(t)),
		...[...used].filter((t) => !TAG_ACCENTS[t]).sort(),
	];
	const placeholder =
		visibleTools.length > SHOW_COUNT_ABOVE
			? `Search ${visibleTools.length} tools`
			: "Search tools";

	app.innerHTML = `
		<div class="home">
			<h1 class="visually-hidden">Tools</h1>
			<div class="filters">
				<input type="search" id="tool-search" class="field" placeholder="${placeholder}" aria-label="Search tools">
				<div class="tags">
					<button type="button" class="btn" id="tag-button" aria-expanded="false" aria-controls="tag-menu"></button>
					<div class="tag-menu" id="tag-menu" hidden>
						<button type="button" data-tag="">All</button>
						${tags.map((t) => `<button type="button" data-tag="${escapeHtml(t)}">${tagHtml(t)}</button>`).join("")}
					</div>
				</div>
			</div>
			<ul class="tool-grid"></ul>
		</div>`;

	const search = app.querySelector("#tool-search");
	const wrap = app.querySelector(".tags");
	const button = app.querySelector("#tag-button");
	const menu = app.querySelector("#tag-menu");

	const setOpen = (open) => {
		menu.hidden = !open;
		button.setAttribute("aria-expanded", String(open));
	};
	const syncTags = () => {
		button.innerHTML = `Tags: ${escapeHtml(activeTag ?? "All")}<span class="arrow">▼</span>`;
		for (const item of menu.children) {
			item.setAttribute(
				"aria-pressed",
				String(item.dataset.tag === (activeTag ?? "")),
			);
		}
	};

	search.value = query;
	search.addEventListener("input", () => {
		query = search.value;
		renderCards();
	});
	button.addEventListener("click", () => setOpen(menu.hidden));
	menu.addEventListener("click", (e) => {
		const item = e.target.closest("button");
		if (!item) return;
		activeTag = item.dataset.tag || null;
		syncTags();
		setOpen(false);
		button.focus();
		renderCards();
	});
	wrap.addEventListener("keydown", (e) => {
		if (e.key === "Escape") {
			setOpen(false);
			button.focus();
		}
	});
	wrap.addEventListener("focusout", (e) => {
		// Safari does not focus clicked buttons, so ignore a null target.
		if (e.relatedTarget && !wrap.contains(e.relatedTarget)) setOpen(false);
	});
	app.onclick = (e) => {
		if (!wrap.contains(e.target)) setOpen(false);
	};

	syncTags();
	renderCards();
}

// Adds a tool's stylesheet and resolves once it has applied, so the tool never
// appears unstyled. A failed load is logged and the tool still mounts.
function loadStylesheet(toolId) {
	const link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = `./tools/${toolId}/tool.css`;
	const ready = new Promise((resolve) => {
		link.onload = resolve;
		link.onerror = () => {
			console.error(`Could not load ${link.href}`);
			resolve();
		};
	});
	document.head.append(link);
	return { link, ready };
}

async function unmountActive() {
	const tool = activeTool;
	activeTool = null;
	if (!tool) return;
	try {
		await tool.unmount?.();
	} catch (err) {
		console.error("Error unmounting tool:", err);
	}
	tool.link?.remove();
}

async function renderTool(toolId, token) {
	const tool = TOOLS.find((t) => t.id === toolId);
	if (!tool) {
		app.innerHTML = `<p class="message error">Tool not found: ${escapeHtml(toolId)}</p>`;
		return;
	}

	document.title = `${tool.name} - kit`;
	app.innerHTML = `
		<div class="tool-view" data-accent="${accentOf(tool.tags[0])}">
			<div class="tool-band">
				<div>
					<h1>${escapeHtml(tool.name)}</h1>
					<p>${escapeHtml(tool.intro)}</p>
				</div>
				<span class="tool-icon" aria-hidden="true">${escapeHtml(tool.icon)}</span>
			</div>
			<div id="tool-mount"><p class="message">Loading...</p></div>
		</div>`;
	const mountPoint = document.getElementById("tool-mount");
	const style = tool.css ? loadStylesheet(tool.id) : null;

	try {
		const [mod] = await Promise.all([
			import(`./tools/${tool.id}/tool.js`),
			style?.ready,
		]);
		// The person may have navigated away while this was loading.
		if (token !== routeToken) {
			style?.link.remove();
			return;
		}
		activeTool = { unmount: mod.unmount, link: style?.link };
		mountPoint.innerHTML = "";
		await mod.mount(mountPoint);
	} catch (err) {
		console.error("Error mounting tool:", err);
		mountPoint.innerHTML = `<p class="message error">Error loading tool: ${escapeHtml(err.message)}</p>`;
	}
}

async function route() {
	const token = ++routeToken;
	await unmountActive();
	if (token !== routeToken) return;

	const id = location.hash.replace(/^#\/?/, "") || null;
	allTools.hidden = !id;
	footer.hidden = Boolean(id);
	app.onclick = null;
	window.scrollTo(0, 0);

	if (id) {
		app.focus();
		await renderTool(id, token);
	} else {
		document.title = "kit";
		renderHome();
		app.focus();
	}
}

window.addEventListener("keydown", (e) => {
	const search = document.getElementById("tool-search");
	if (search && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
		e.preventDefault();
		search.focus();
		search.select();
	}
});

window.addEventListener("hashchange", route);
route();
