const MAX_MATCHES = 500;

const FLAGS = [
	{ flag: "g", label: "Global" },
	{ flag: "i", label: "Ignore case" },
	{ flag: "m", label: "Multiline" },
];

const CHEATS = [
	[".", "Any character except a newline"],
	["\\d \\w \\s", "Digit, word character, space"],
	["\\D \\W \\S", "Not a digit, word character, space"],
	["[abc] [^abc]", "Any of these, none of these"],
	["^ $", "Start, end"],
	["\\b", "Word boundary"],
	["* + ?", "0 or more, 1 or more, 0 or 1"],
	["{2,5}", "Between 2 and 5 times"],
	["*? +?", "As few as possible"],
	["(x) (?:x)", "Group, group without capture"],
	["a|b", "a or b"],
	["\\.", "A literal dot"],
];

function escapeHtml(s) {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function mount(container) {
	container.innerHTML = `
		<div class="workspace regex">
			<section class="pane">
				<h2><label for="pattern">Pattern</label></h2>
				<input id="pattern" class="field mono" type="text" spellcheck="false" autocomplete="off">
				<p class="pane-note error" id="pattern-error" role="status" hidden></p>
				<h2><label for="test-text">Test text</label></h2>
				<div class="regex-editor">
					<pre class="mono" id="marks" aria-hidden="true"></pre>
					<textarea id="test-text" class="field mono" spellcheck="false"></textarea>
				</div>
			</section>
			<aside class="pane">
				<div id="results">
					<h2 id="count" role="status"></h2>
					<table class="data-table">
						<thead><tr><th>Match</th><th>Position</th></tr></thead>
						<tbody id="rows"></tbody>
					</table>
				</div>
				<div id="cheats" hidden>
					<h2>Cheat sheet</h2>
					<table class="data-table">
						<tbody>${CHEATS.map(([p, d]) => `<tr><td><code>${escapeHtml(p)}</code></td><td>${d}</td></tr>`).join("")}</tbody>
					</table>
				</div>
			</aside>
		</div>
		<div class="actionbar">
			${FLAGS.map((f) => `<button type="button" class="btn" data-flag="${f.flag}" aria-pressed="${f.flag === "g"}">${f.label}</button>`).join("")}
			<button type="button" class="btn" id="cheat-btn" aria-expanded="false">Cheat sheet</button>
			<button type="button" class="btn" id="copy-btn">Copy pattern</button>
		</div>`;

	const $ = (id) => container.querySelector(`#${id}`);
	const pattern = $("pattern");
	const text = $("test-text");
	const marks = $("marks");
	const flags = new Set(["g"]);

	function findMatches(regex, value) {
		if (!regex.global) {
			const one = regex.exec(value);
			return one ? [one] : [];
		}
		const found = [];
		for (const match of value.matchAll(regex)) {
			found.push(match);
			if (found.length === MAX_MATCHES) break;
		}
		return found;
	}

	function update() {
		const value = text.value;
		let matches = [];
		let error = "";
		if (pattern.value) {
			try {
				matches = findMatches(
					new RegExp(pattern.value, [...flags].join("")),
					value,
				);
			} catch (err) {
				error = err.message;
			}
		}
		$("pattern-error").textContent = error;
		$("pattern-error").hidden = !error;

		let html = "";
		let last = 0;
		for (const m of matches) {
			if (!m[0]) continue;
			html += `${escapeHtml(value.slice(last, m.index))}<mark>${escapeHtml(m[0])}</mark>`;
			last = m.index + m[0].length;
		}
		// The extra newline keeps the backdrop as tall as the textarea's content.
		marks.innerHTML = `${html}${escapeHtml(value.slice(last))}\n`;

		const n = matches.length;
		$("count").textContent =
			`${n}${n === MAX_MATCHES ? "+" : ""} match${n === 1 ? "" : "es"}`;
		$("rows").innerHTML = matches
			.map((m) => {
				const groups = m
					.slice(1)
					.map(
						(g, i) =>
							`<div class="regex-group">$${i + 1}: ${escapeHtml(g ?? "")}</div>`,
					)
					.join("");
				return `<tr><td>${escapeHtml(m[0])}${groups}</td><td>${m.index}-${m.index + m[0].length}</td></tr>`;
			})
			.join("");
		marks.scrollTop = text.scrollTop;
	}

	pattern.addEventListener("input", update);
	text.addEventListener("input", update);
	text.addEventListener("scroll", () => {
		marks.scrollTop = text.scrollTop;
	});
	for (const button of container.querySelectorAll("[data-flag]")) {
		button.addEventListener("click", () => {
			const { flag } = button.dataset;
			if (!flags.delete(flag)) flags.add(flag);
			button.setAttribute("aria-pressed", String(flags.has(flag)));
			update();
		});
	}
	$("cheat-btn").addEventListener("click", () => {
		const show = $("cheats").hidden;
		$("cheats").hidden = !show;
		$("results").hidden = show;
		$("cheat-btn").setAttribute("aria-expanded", String(show));
	});
	$("copy-btn").addEventListener("click", async () => {
		await navigator.clipboard.writeText(pattern.value);
		$("copy-btn").textContent = "Copied";
		setTimeout(() => {
			$("copy-btn").textContent = "Copy pattern";
		}, 1500);
	});

	update();
}

export async function unmount() {}
