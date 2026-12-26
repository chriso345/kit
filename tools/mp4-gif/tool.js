const PRESET_KEY = "kit-gif-presets";
const CELLS = 10;
const DITHER = {
	smooth: "sierra2_4a",
	pattern: "bayer:bayer_scale=3",
	none: "none",
};
const CROPS = { "1:1": 1, "16:9": 16 / 9, "4:3": 4 / 3, "9:16": 9 / 16 };
const DEFAULTS = {
	width: "480",
	fps: "12",
	loop: "0",
	speed: "1",
	colours: "256",
	dither: "smooth",
	crop: "original",
	boomerang: false,
	shrink: true,
};

let cleanup = () => {};

const options = (list) =>
	list
		.map(([value, label]) => `<option value="${value}">${label}</option>`)
		.join("");

function clock(s) {
	const whole = Math.round(s * 10) / 10;
	const min = Math.floor(whole / 60);
	const sec = whole - min * 60;
	return `${min}:${sec < 10 ? "0" : ""}${Number.isInteger(sec) ? sec : sec.toFixed(1)}`;
}

function readPresets() {
	try {
		return JSON.parse(localStorage.getItem(PRESET_KEY)) ?? {};
	} catch {
		return {};
	}
}

export async function mount(container) {
	container.innerHTML = `
		<div class="workspace gif">
			<section class="pane">
				<h2 id="name">No video chosen</h2>
				<div class="gif-stage" id="stage">
					<video id="video" playsinline muted preload="metadata" hidden></video>
					<img id="result" alt="Your GIF" hidden>
					<button type="button" id="stage-btn">Choose a video</button>
				</div>
				<div class="gif-strip" id="strip" aria-hidden="true">
					${"<span></span>".repeat(CELLS)}<i id="selection" hidden></i>
				</div>
				<p class="pane-note" id="status" role="status">Drop an MP4 above, or choose one.</p>
			</section>
			<aside class="pane gif-output">
				<h2>Output</h2>
				<label>Preset<select id="preset" class="field"></select></label>
				<div class="pair">
					<label>Width (px)<input id="width" class="field" type="number" min="16" max="1280"></label>
					<label>Frames per second<input id="fps" class="field" type="number" min="1" max="30"></label>
				</div>
				<label>Loop<select id="loop" class="field">${options([
					["0", "Forever"],
					["-1", "Once"],
					["2", "3 times"],
				])}</select></label>
				<button type="button" class="btn" id="advanced-btn" aria-expanded="false" aria-controls="advanced">Advanced options<span class="arrow">▼</span></button>
				<div id="advanced" hidden>
					<div class="pair">
						<label>Start (s)<input id="start" class="field" type="number" min="0" step="0.1" value="0"></label>
						<label>End (s)<input id="end" class="field" type="number" min="0" step="0.1" value="0"></label>
					</div>
					<div class="pair">
						<label>Speed<select id="speed" class="field">${options([
							["0.5", "0.5x"],
							["1", "1x"],
							["1.5", "1.5x"],
							["2", "2x"],
						])}</select></label>
						<label>Colours<select id="colours" class="field">${options([
							["256", "256"],
							["128", "128"],
							["64", "64"],
							["32", "32"],
						])}</select></label>
					</div>
					<div class="pair">
						<label>Dithering<select id="dither" class="field">${options([
							["smooth", "Smooth"],
							["pattern", "Pattern"],
							["none", "None"],
						])}</select></label>
						<label>Crop<select id="crop" class="field">${options([["original", "Original"], ...Object.keys(CROPS).map((c) => [c, c])])}</select></label>
					</div>
					<label class="check"><input id="boomerang" type="checkbox">Play forwards, then backwards</label>
					<label class="check"><input id="shrink" type="checkbox">Shrink file size</label>
				</div>
				<div class="gif-save">
					<input id="preset-name" class="field" placeholder="Preset name" aria-label="Preset name">
					<button type="button" class="btn" id="save-btn">Save preset</button>
				</div>
			</aside>
		</div>
		<div class="actionbar">
			<button type="button" class="btn btn-primary" id="make-btn" disabled>Make GIF</button>
			<a class="btn" id="download" download="output.gif" hidden>Download GIF</a>
			<button type="button" class="btn" id="choose-btn">Choose a video</button>
			<input type="file" id="file" accept="video/mp4" hidden>
		</div>`;

	const $ = (id) => container.querySelector(`#${id}`);
	const video = $("video");
	const strip = $("strip");

	let ffmpeg = null;
	let file = null;
	let videoUrl = null;
	let gifUrl = null;
	let duration = 0;
	let gone = false;
	let busy = false;

	cleanup = () => {
		gone = true;
		ffmpeg?.terminate();
		if (videoUrl) URL.revokeObjectURL(videoUrl);
		if (gifUrl) URL.revokeObjectURL(gifUrl);
	};

	const setStatus = (message, isError = false) => {
		$("status").textContent = message;
		$("status").classList.toggle("error", isError);
	};

	function applySettings(settings) {
		for (const [key, value] of Object.entries({ ...DEFAULTS, ...settings })) {
			if (typeof value === "boolean") $(key).checked = value;
			else $(key).value = value;
		}
	}

	const readSettings = () =>
		Object.fromEntries(
			Object.keys(DEFAULTS).map((key) => [
				key,
				$(key).type === "checkbox" ? $(key).checked : $(key).value,
			]),
		);

	function fillPresets(selected = "") {
		const select = $("preset");
		select.replaceChildren(new Option("Default", ""));
		for (const name of Object.keys(readPresets()))
			select.add(new Option(name, name));
		select.value = selected;
	}

	function range() {
		const start = Math.min(
			Math.max(Number($("start").value) || 0, 0),
			duration,
		);
		const end = Math.min(Math.max(Number($("end").value) || 0, 0), duration);
		return { start, end };
	}

	function drawRange() {
		const { start, end } = range();
		const selection = $("selection");
		selection.hidden = !duration;
		if (!duration) return;
		selection.style.left = `${(start / duration) * 100}%`;
		selection.style.width = `${(Math.max(0, end - start) / duration) * 100}%`;
		if (end > start) {
			setStatus(
				`Selected ${clock(start)} to ${clock(end)} (${Math.round((end - start) * 10) / 10} seconds)`,
			);
		} else {
			setStatus("The end must be after the start.", true);
		}
		$("make-btn").disabled = busy || end <= start;
	}

	function showVideo() {
		$("result").hidden = true;
		video.hidden = false;
		$("stage-btn").textContent = "Play preview";
		$("stage-btn").hidden = false;
	}

	function setFile(next) {
		if (!next) return;
		if (next.type !== "video/mp4") {
			setStatus("Please choose an MP4 file.", true);
			return;
		}
		file = next;
		duration = 0;
		if (videoUrl) URL.revokeObjectURL(videoUrl);
		videoUrl = URL.createObjectURL(file);
		video.src = videoUrl;
		$("name").textContent = file.name;
		$("choose-btn").textContent = "Choose another video";
		$("download").hidden = true;
		$("make-btn").disabled = true;
		showVideo();
	}

	video.addEventListener("loadedmetadata", () => {
		duration = video.duration;
		$("start").value = 0;
		$("end").value = Math.floor(duration * 10) / 10;
		drawRange();
	});
	video.addEventListener("error", () => {
		setStatus("This browser cannot play that video.", true);
	});
	video.addEventListener("timeupdate", () => {
		const { end } = range();
		if (!video.paused && video.currentTime >= end) video.pause();
	});
	video.addEventListener("pause", () => {
		if (!video.hidden) $("stage-btn").hidden = false;
	});

	$("stage-btn").addEventListener("click", () => {
		if (!file) {
			$("file").click();
		} else if (video.hidden) {
			showVideo();
		} else {
			const { start, end } = range();
			if (video.currentTime < start || video.currentTime >= end - 0.05) {
				video.currentTime = start;
			}
			$("stage-btn").hidden = true;
			video.play();
		}
	});
	video.addEventListener("click", () => video.pause());

	// Drag across the strip to choose a range. Start and End do the same by keyboard.
	let anchor = null;
	const timeAt = (e) => {
		const box = strip.getBoundingClientRect();
		const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
		return Math.round(share * duration * 10) / 10;
	};
	strip.addEventListener("pointerdown", (e) => {
		if (!duration) return;
		anchor = timeAt(e);
		strip.setPointerCapture(e.pointerId);
	});
	strip.addEventListener("pointermove", (e) => {
		if (anchor === null) return;
		const now = timeAt(e);
		$("start").value = Math.min(anchor, now);
		$("end").value = Math.max(anchor, now);
		video.currentTime = now;
		drawRange();
	});
	for (const type of ["pointerup", "pointercancel"]) {
		strip.addEventListener(type, () => {
			anchor = null;
		});
	}
	$("start").addEventListener("input", drawRange);
	$("end").addEventListener("input", drawRange);

	$("choose-btn").addEventListener("click", () => $("file").click());
	$("file").addEventListener("change", () => {
		setFile($("file").files?.[0]);
		$("file").value = "";
	});
	$("stage").addEventListener("dragover", (e) => e.preventDefault());
	$("stage").addEventListener("drop", (e) => {
		e.preventDefault();
		setFile(e.dataTransfer?.files?.[0]);
	});

	$("advanced-btn").addEventListener("click", () => {
		const expanded = $("advanced-btn").getAttribute("aria-expanded") === "true";
		$("advanced").hidden = expanded;
		$("advanced-btn").setAttribute("aria-expanded", String(!expanded));
	});

	$("preset").addEventListener("change", () => {
		applySettings(readPresets()[$("preset").value]);
		$("preset-name").value = $("preset").value;
	});
	$("save-btn").addEventListener("click", () => {
		const name = $("preset-name").value.trim();
		if (!name) {
			$("preset-name").focus();
			return;
		}
		try {
			localStorage.setItem(
				PRESET_KEY,
				JSON.stringify({ ...readPresets(), [name]: readSettings() }),
			);
			fillPresets(name);
			setStatus(`Saved preset "${name}".`);
		} catch {
			setStatus("This browser would not save the preset.", true);
		}
	});

	async function loadFFmpeg() {
		if (ffmpeg) return ffmpeg;
		setStatus("Loading ffmpeg...");
		const { FFmpeg } = await import(
			new URL("./vendor/ffmpeg/index.js", import.meta.url)
		);
		const core = new URL("./vendor/core/", import.meta.url).href;
		const next = new FFmpeg();
		next.on("progress", ({ progress }) => {
			setStatus(`Making GIF... ${Math.round(Math.min(1, progress) * 100)}%`);
		});
		await next.load({
			coreURL: `${core}ffmpeg-core.js`,
			wasmURL: `${core}ffmpeg-core.wasm`,
		});
		ffmpeg = next;
		return ffmpeg;
	}

	function filters(s) {
		const list = [];
		const ratio = CROPS[s.crop];
		if (ratio) list.push(`crop='min(iw,ih*${ratio})':'min(ih,iw/${ratio})'`);
		list.push(`setpts=PTS/${Number(s.speed)}`);
		list.push(`fps=${Number(s.fps) || 12}`);
		list.push(`scale=${Number(s.width) || 480}:-1:flags=lanczos`);
		const chain = list.join(",");
		return s.boomerang
			? `${chain},split[f][b];[b]reverse[r];[f][r]concat=n=2:v=1`
			: chain;
	}

	$("make-btn").addEventListener("click", async () => {
		const { start, end } = range();
		const settings = readSettings();
		busy = true;
		$("make-btn").disabled = true;
		try {
			const ff = await loadFFmpeg();
			if (gone) return;
			await ff.writeFile("input.mp4", new Uint8Array(await file.arrayBuffer()));
			const trim = [
				"-ss",
				String(start),
				"-t",
				String(end - start),
				"-i",
				"input.mp4",
			];
			const vf = filters(settings);
			const stats = settings.shrink ? ":stats_mode=diff" : "";
			const diff = settings.shrink ? ":diff_mode=rectangle" : "";
			const exec = async (args) => {
				if ((await ff.exec(args)) !== 0)
					throw new Error("ffmpeg could not convert this video.");
			};
			await exec([
				...trim,
				"-filter_complex",
				`${vf},palettegen=max_colors=${settings.colours}${stats}`,
				"-y",
				"palette.png",
			]);
			await exec([
				...trim,
				"-i",
				"palette.png",
				"-filter_complex",
				`${vf}[x];[x][1:v]paletteuse=dither=${DITHER[settings.dither]}${diff}`,
				"-loop",
				settings.loop,
				"-y",
				"output.gif",
			]);

			const data = await ff.readFile("output.gif");
			if (gifUrl) URL.revokeObjectURL(gifUrl);
			gifUrl = URL.createObjectURL(new Blob([data], { type: "image/gif" }));
			video.pause();
			video.hidden = true;
			$("result").src = gifUrl;
			$("result").hidden = false;
			$("stage-btn").textContent = "Back to video";
			$("stage-btn").hidden = false;
			$("download").href = gifUrl;
			$("download").hidden = false;
			setStatus(`Done: ${(data.length / 1024 / 1024).toFixed(1)} MB`);
			for (const name of ["input.mp4", "palette.png", "output.gif"])
				await ff.deleteFile(name);
		} catch (err) {
			if (gone) return;
			console.error("Conversion failed:", err);
			setStatus(`Error: ${err.message ?? err}`, true);
		} finally {
			busy = false;
			$("make-btn").disabled = false;
		}
	});

	fillPresets();
	applySettings();
}

export async function unmount() {
	cleanup();
}
