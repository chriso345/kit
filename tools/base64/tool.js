const IMAGE_SIGNATURES = [
	{ mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
	{ mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
	{ mime: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38] },
	{ mime: "image/bmp", bytes: [0x42, 0x4d] },
	{
		mime: "image/webp",
		bytes: [0x52, 0x49, 0x46, 0x46],
		extra: { bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 },
	},
];

function sniffImageMime(bytes) {
	for (const sig of IMAGE_SIGNATURES) {
		if (bytes.length < sig.bytes.length) continue;
		let match = sig.bytes.every((b, i) => bytes[i] === b);
		if (match && sig.extra) {
			match = sig.extra.bytes.every(
				(b, i) => bytes[sig.extra.offset + i] === b,
			);
		}
		if (match) return sig.mime;
	}
	return null;
}

let wasmExports = null;

async function loadWasm() {
	if (wasmExports) return wasmExports;
	const wasmUrl = new URL("./base64.wasm", import.meta.url);
	const bytes = await fetch(wasmUrl).then((r) => r.arrayBuffer());
	const { instance } = await WebAssembly.instantiate(bytes, {});
	wasmExports = instance.exports;
	return wasmExports;
}

function encodeBytes(exports, bytes) {
	if (bytes.length > exports.input_capacity()) {
		throw new Error(`Input too large (max ${exports.input_capacity()} bytes)`);
	}
	new Uint8Array(exports.memory.buffer).set(bytes, exports.input_ptr());
	const outLen = exports.encode(bytes.length);
	const outPtr = exports.output_ptr();
	return new Uint8Array(exports.memory.buffer).slice(outPtr, outPtr + outLen);
}

function decodeBytes(exports, base64Bytes) {
	if (base64Bytes.length > exports.input_capacity()) {
		throw new Error(`Input too large (max ${exports.input_capacity()} bytes)`);
	}
	new Uint8Array(exports.memory.buffer).set(base64Bytes, exports.input_ptr());
	const outLen = exports.decode(base64Bytes.length);
	if (exports.had_decode_error()) throw new Error("Invalid base64 input");
	const outPtr = exports.output_ptr();
	return new Uint8Array(exports.memory.buffer).slice(outPtr, outPtr + outLen);
}

export async function mount(container) {
	container.innerHTML = `
		<div class="workspace">
			<section class="pane">
				<h2><label for="text-input">Text</label></h2>
				<textarea id="text-input" class="field mono" spellcheck="false"></textarea>
				<img id="preview" class="b64-preview" alt="Image preview" hidden>
				<p class="pane-note" id="text-note" role="status"></p>
			</section>
			<section class="pane">
				<h2><label for="b64-input">Base64</label></h2>
				<textarea id="b64-input" class="field mono" spellcheck="false"></textarea>
				<p class="pane-note" id="b64-note" role="status"></p>
			</section>
		</div>
		<div class="actionbar">
			<button type="button" class="btn" data-mode="encode">Encode</button>
			<button type="button" class="btn" data-mode="decode">Decode</button>
			<label class="btn">Choose a file<input type="file" class="visually-hidden"></label>
			<button type="button" class="btn" id="copy-btn">Copy result</button>
		</div>`;

	const textBox = container.querySelector("#text-input");
	const b64Box = container.querySelector("#b64-input");
	const textNote = container.querySelector("#text-note");
	const b64Note = container.querySelector("#b64-note");
	const preview = container.querySelector("#preview");
	const fileInput = container.querySelector('input[type="file"]');
	const copyBtn = container.querySelector("#copy-btn");
	const modeButtons = container.querySelectorAll("[data-mode]");

	let mode = "encode";
	let fileBytes = null;
	let run = 0;

	const plural = (n, word) =>
		`${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

	function showPreview(bytes) {
		if (preview.src) URL.revokeObjectURL(preview.src);
		preview.removeAttribute("src");
		const mime = bytes && sniffImageMime(bytes);
		preview.hidden = !mime;
		if (mime)
			preview.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
	}

	function setError(note, message) {
		note.textContent = message;
		note.classList.toggle("error", Boolean(message));
	}

	// The left pane is the source when encoding, the right one when decoding.
	async function convert() {
		const current = ++run;
		setError(textNote, "");
		setError(b64Note, "");
		try {
			const wasm = await loadWasm();
			if (current !== run) return;
			if (mode === "encode") {
				const bytes = fileBytes ?? new TextEncoder().encode(textBox.value);
				b64Box.value = new TextDecoder().decode(encodeBytes(wasm, bytes));
				textNote.textContent = plural(bytes.length, "byte");
				b64Note.textContent = plural(b64Box.value.length, "character");
				showPreview(fileBytes);
			} else {
				const source = b64Box.value.trim().replace(/^data:[^,]*,/, "");
				b64Note.textContent = plural(source.length, "character");
				const decoded = decodeBytes(wasm, new TextEncoder().encode(source));
				try {
					textBox.value = new TextDecoder("utf-8", { fatal: true }).decode(
						decoded,
					);
					textNote.textContent = plural(decoded.length, "byte");
				} catch {
					textBox.value = "";
					textNote.textContent = `${plural(decoded.length, "byte")}, not readable as text`;
				}
				showPreview(decoded);
			}
		} catch (err) {
			console.error(err);
			(mode === "encode" ? b64Box : textBox).value = "";
			showPreview(null);
			setError(mode === "encode" ? textNote : b64Note, err.message);
		}
	}

	function setMode(next) {
		mode = next;
		for (const b of modeButtons) {
			b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
		}
		convert();
	}

	for (const b of modeButtons) {
		b.addEventListener("click", () => setMode(b.dataset.mode));
	}
	textBox.addEventListener("input", () => {
		fileBytes = null;
		if (mode === "encode") convert();
		else setMode("encode");
	});
	b64Box.addEventListener("input", () => {
		fileBytes = null;
		if (mode === "decode") convert();
		else setMode("decode");
	});
	fileInput.addEventListener("change", async () => {
		const file = fileInput.files?.[0];
		if (!file) return;
		const bytes = new Uint8Array(await file.arrayBuffer());
		fileInput.value = "";
		if (mode === "encode") {
			fileBytes = bytes;
			textBox.value = `(file: ${file.name})`;
		} else {
			b64Box.value = new TextDecoder().decode(bytes);
		}
		convert();
	});
	copyBtn.addEventListener("click", async () => {
		const out = mode === "encode" ? b64Box : textBox;
		await navigator.clipboard.writeText(out.value);
		copyBtn.textContent = "Copied";
		setTimeout(() => {
			copyBtn.textContent = "Copy result";
		}, 1500);
	});

	setMode("encode");
}

export async function unmount() {}
