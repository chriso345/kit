const INDENTS = [
	{ label: "2 spaces", value: 2 },
	{ label: "4 spaces", value: 4 },
	{ label: "Tabs", value: "\t" },
];

function sortKeys(value) {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.keys(value)
			.sort()
			.map((key) => [key, sortKeys(value[key])]),
	);
}

function describeError(text, err) {
	const pos = err.message.match(/position (\d+)/);
	if (!pos || err.message.includes("line ")) return err.message;
	const before = text.slice(0, Number(pos[1]));
	const line = before.split("\n").length;
	const column = before.length - before.lastIndexOf("\n");
	return `${err.message} (line ${line}, column ${column})`;
}

export async function mount(container) {
	container.innerHTML = `
		<div class="workspace">
			<section class="pane">
				<h2><label for="json-input">Input</label></h2>
				<textarea id="json-input" class="field mono" spellcheck="false" placeholder="Paste JSON here"></textarea>
			</section>
			<section class="pane">
				<h2><label for="json-output" id="output-label">Formatted</label></h2>
				<textarea id="json-output" class="field mono" spellcheck="false" readonly></textarea>
				<p class="pane-note json-status" id="status" role="status"></p>
			</section>
		</div>
		<div class="actionbar">
			<button type="button" class="btn" id="format-btn">Format</button>
			<button type="button" class="btn" id="minify-btn">Minify</button>
			<button type="button" class="btn" id="indent-btn" title="Change indentation"></button>
			<button type="button" class="btn" id="sort-btn" aria-pressed="false">Sort keys</button>
			<button type="button" class="btn" id="copy-btn" disabled>Copy result</button>
		</div>`;

	const $ = (id) => container.querySelector(`#${id}`);
	const input = $("json-input");
	const output = $("json-output");
	const status = $("status");

	let minify = false;
	let sort = false;
	let indent = 0;

	function update() {
		$("format-btn").setAttribute("aria-pressed", String(!minify));
		$("minify-btn").setAttribute("aria-pressed", String(minify));
		$("sort-btn").setAttribute("aria-pressed", String(sort));
		$("indent-btn").textContent = INDENTS[indent].label;
		$("output-label").textContent = minify ? "Minified" : "Formatted";

		const text = input.value;
		output.value = "";
		status.textContent = "";
		status.classList.remove("error");
		if (text.trim()) {
			try {
				let data = JSON.parse(text);
				if (sort) data = sortKeys(data);
				output.value = JSON.stringify(
					data,
					null,
					minify ? 0 : INDENTS[indent].value,
				);
				status.textContent = "Valid JSON";
			} catch (err) {
				status.textContent = `Invalid JSON: ${describeError(text, err)}`;
				status.classList.add("error");
			}
		}
		$("copy-btn").disabled = !output.value;
	}

	input.addEventListener("input", update);
	$("format-btn").addEventListener("click", () => {
		minify = false;
		update();
	});
	$("minify-btn").addEventListener("click", () => {
		minify = true;
		update();
	});
	$("indent-btn").addEventListener("click", () => {
		indent = (indent + 1) % INDENTS.length;
		update();
	});
	$("sort-btn").addEventListener("click", () => {
		sort = !sort;
		update();
	});
	$("copy-btn").addEventListener("click", async () => {
		await navigator.clipboard.writeText(output.value);
		status.textContent = "Copied";
	});

	update();
}

export async function unmount() {}
