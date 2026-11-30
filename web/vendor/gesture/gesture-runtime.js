//#region src/camera/camera.ts
var CameraSource = class {
	video;
	stream;
	generation = 0;
	onDisconnect;
	constructor(video) {
		this.video = video;
	}
	async devices() {
		return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
	}
	async start(deviceId) {
		this.stop();
		const generation = this.generation;
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: {
				width: { ideal: 640 },
				height: { ideal: 480 },
				frameRate: { ideal: 30 },
				...deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" }
			}
		});
		if (generation !== this.generation) {
			stream.getTracks().forEach((t) => t.stop());
			return false;
		}
		this.stream = stream;
		for (const track of stream.getVideoTracks()) track.addEventListener("ended", () => {
			if (generation === this.generation) this.onDisconnect?.();
		}, { once: true });
		this.video.srcObject = stream;
		try {
			await this.video.play();
		} catch (error) {
			if (generation !== this.generation) return false;
			this.stop();
			throw error;
		}
		return generation === this.generation;
	}
	stop() {
		this.generation++;
		this.stream?.getTracks().forEach((t) => t.stop());
		this.stream = void 0;
		this.video.srcObject = null;
	}
};
//#endregion
//#region src/tracking/tracker-core.ts
var Tracker$1 = class {
	options;
	constructor(options) {
		this.options = options;
	}
	worker;
	busy = false;
	generation = 0;
	ready = false;
	cancelInit;
	onFrame;
	onError;
	async start() {
		this.stop();
		const generation = this.generation;
		const worker = this.options.createWorker();
		this.worker = worker;
		await new Promise((resolve, reject) => {
			const fail = (message) => {
				if (generation !== this.generation) return;
				this.ready = false;
				this.busy = false;
				clearTimeout(timeout);
				this.cancelInit = void 0;
				worker.terminate();
				this.worker = void 0;
				reject(new Error(message));
				this.onError?.(message);
			};
			const timeout = globalThis.setTimeout(() => fail("识别资源加载超时，请检查 vision 资源"), 3e4);
			this.cancelInit = (error) => {
				clearTimeout(timeout);
				reject(error);
			};
			worker.onmessage = (event) => {
				if (generation !== this.generation) return;
				if (event.data.type === "ready") {
					this.ready = true;
					clearTimeout(timeout);
					this.cancelInit = void 0;
					resolve();
				} else if (event.data.type === "result") {
					this.busy = false;
					this.onFrame?.(event.data.frame);
				} else fail(event.data.error);
			};
			worker.onerror = (event) => fail(event.message);
			try {
				worker.postMessage({
					type: "init",
					...this.options.resources()
				});
			} catch (error) {
				fail(error instanceof Error ? error.message : String(error));
			}
		});
	}
	async detect(video, timestamp) {
		if (!this.ready || this.busy || video.readyState < 2) return;
		this.busy = true;
		const generation = this.generation;
		let bitmap;
		try {
			bitmap = await createImageBitmap(video);
			if (generation !== this.generation || !this.worker) {
				bitmap.close();
				return;
			}
			this.worker.postMessage({
				type: "frame",
				bitmap,
				timestamp
			}, [bitmap]);
			bitmap = void 0;
		} catch (error) {
			bitmap?.close();
			if (generation === this.generation) {
				this.busy = false;
				this.onError?.(String(error));
			}
		}
	}
	stop() {
		this.generation++;
		this.cancelInit?.(/* @__PURE__ */ new Error("识别初始化已取消"));
		this.cancelInit = void 0;
		this.worker?.terminate();
		this.worker = void 0;
		this.ready = false;
		this.busy = false;
	}
};
//#endregion
//#region src/embed/tracker.ts
var visionBase = new URL("/vision/", location.href).href;
function setVisionBase(url) {
	visionBase = new URL(url, location.href).href.replace(/\/?$/, "/");
}
var Tracker = class extends Tracker$1 {
	constructor() {
		super({
			createWorker: () => new Worker(new URL(
				/* @vite-ignore */
				new URL("gesture-worker.js", import.meta.url).href,
				"" + import.meta.url
			), { type: "module" }),
			resources: () => ({
				wasm: new URL("wasm", visionBase).href,
				model: new URL("hand_landmarker.task", visionBase).href
			})
		});
	}
};
//#endregion
//#region src/shared/config.ts
var CONFIG = {
	pinchEnter: .25,
	pinchExit: .3,
	confirmMs: 100,
	releaseConfirmMs: 40,
	fingerGuideMaxRatio: .8,
	menuHoldMs: 600,
	menuCloseHoldMs: 200,
	lossMs: 200,
	identityRadius: .18,
	minimumScore: .5,
	operatorScore: .8,
	xyGain: 5,
	depthGain: 2,
	maxDepthRatio: 2.5,
	minFacing: .6,
	rotateGain: Math.PI,
	rotationSnap: Math.PI / 12,
	heightGain: 3,
	room: {
		width: 6,
		depth: 5,
		height: 3
	},
	filter: {
		minCutoff: 1.8,
		beta: .03,
		derivativeCutoff: 1
	},
	minScale: .5,
	maxScale: 2,
	inferenceInterval: 1e3 / 30
};
//#endregion
//#region src/shared/filter.ts
var OneEuroFilter = class {
	minCutoff;
	beta;
	derivativeCutoff;
	value;
	derivative = 0;
	raw;
	time;
	constructor(minCutoff = 1.8, beta = .03, derivativeCutoff = 1) {
		this.minCutoff = minCutoff;
		this.beta = beta;
		this.derivativeCutoff = derivativeCutoff;
	}
	update(value, timeMs) {
		if (this.value === void 0 || this.time === void 0) {
			this.value = value;
			this.raw = value;
			this.time = timeMs;
			return value;
		}
		const dt = Math.max(.001, (timeMs - this.time) / 1e3);
		const alpha = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
		this.derivative += alpha(this.derivativeCutoff) * ((value - this.raw) / dt - this.derivative);
		this.value += alpha(this.minCutoff + this.beta * Math.abs(this.derivative)) * (value - this.value);
		this.time = timeMs;
		this.raw = value;
		return this.value;
	}
	reset() {
		this.value = void 0;
		this.raw = void 0;
		this.time = void 0;
		this.derivative = 0;
	}
};
//#endregion
//#region src/gestures/features.ts
var distance$2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function features(hand, aspect = 4 / 3) {
	const p = hand.landmarks;
	const n = p.map((v) => ({
		x: v.x * aspect,
		y: v.y,
		z: v.z * aspect
	}));
	const scale = (distance$2(n[0], n[5]) + distance$2(n[0], n[9]) + distance$2(n[0], n[17])) / 3;
	const projected = (i) => Math.hypot(n[i].x - n[0].x, n[i].y - n[0].y);
	const palmScale = (projected(5) + projected(9) + projected(17)) / 3;
	const w = hand.world.length === 21 ? hand.world : n;
	const a = {
		x: w[5].x - w[0].x,
		y: w[5].y - w[0].y,
		z: w[5].z - w[0].z
	};
	const b = {
		x: w[17].x - w[0].x,
		y: w[17].y - w[0].y,
		z: w[17].z - w[0].z
	};
	const cross = {
		x: a.y * b.z - a.z * b.y,
		y: a.z * b.x - a.x * b.z,
		z: a.x * b.y - a.y * b.x
	};
	const facing = Math.abs(cross.z) / Math.max(1e-6, Math.hypot(cross.x, cross.y, cross.z));
	const extended = [
		[8, 6],
		[12, 10],
		[16, 14],
		[20, 18]
	].every(([tip, pip]) => distance$2(n[tip], n[0]) > distance$2(n[pip], n[0]) * 1.15);
	return {
		pointer: {
			x: 1 - (p[4].x + p[8].x) / 2,
			y: (p[4].y + p[8].y) / 2
		},
		fingertips: {
			thumb: {
				x: 1 - p[4].x,
				y: p[4].y
			},
			index: {
				x: 1 - p[8].x,
				y: p[8].y
			}
		},
		wrist: {
			x: p[0].x,
			y: p[0].y
		},
		palmScale,
		pinchRatio: distance$2(n[4], n[8]) / Math.max(1e-6, scale),
		openPalm: extended && distance$2(n[4], n[8]) / Math.max(1e-6, scale) > .5,
		closedFist: [
			[8, 6],
			[12, 10],
			[16, 14],
			[20, 18]
		].every(([tip, pip]) => distance$2(n[tip], n[0]) < distance$2(n[pip], n[0]) * .95),
		frontFacing: facing >= CONFIG.minFacing
	};
}
//#endregion
//#region src/gestures/engine.ts
var PinchLatch = class {
	active = false;
	pending;
	desired = false;
	blocked = false;
	update(ratio, time) {
		let started = false, ended = false;
		if (this.blocked) {
			if (ratio >= CONFIG.pinchExit) {
				this.blocked = false;
				this.active = false;
				this.pending = void 0;
			}
			return {
				pinching: false,
				started,
				ended,
				releasing: false
			};
		}
		const desired = this.active ? ratio < CONFIG.pinchExit : ratio < CONFIG.pinchEnter;
		const releasing = this.active && !desired;
		if (desired === this.active) this.pending = void 0;
		else if (this.pending === void 0 || desired !== this.desired) {
			this.pending = time;
			this.desired = desired;
		} else if (time - this.pending >= (desired ? CONFIG.confirmMs : CONFIG.releaseConfirmMs)) {
			this.active = desired;
			this.pending = void 0;
			started = desired;
			ended = !desired;
		}
		return {
			pinching: this.active,
			started,
			ended,
			releasing
		};
	}
	interrupt() {
		this.active = false;
		this.pending = void 0;
		this.blocked = true;
	}
};
var SignalTracker = class {
	latch = new PinchLatch();
	filters = [
		new OneEuroFilter(),
		new OneEuroFilter(),
		new OneEuroFilter(1, .01)
	];
	wrist;
	stable;
	update(hand, time, aspect) {
		const f = features(hand, aspect);
		this.wrist = f.wrist;
		const pinch = this.latch.update(f.pinchRatio, time);
		const motion = pinch.releasing && this.stable ? this.stable : {
			pointer: {
				x: this.filters[0].update(f.pointer.x, time),
				y: this.filters[1].update(f.pointer.y, time)
			},
			palmScale: this.filters[2].update(f.palmScale, time)
		};
		this.stable = motion;
		const pointer = motion.pointer;
		const offset = {
			x: pointer.x - f.pointer.x,
			y: pointer.y - f.pointer.y
		};
		const tip = (p) => ({
			x: p.x + offset.x,
			y: p.y + offset.y
		});
		return {
			...f,
			pointer,
			fingertips: {
				thumb: tip(f.fingertips.thumb),
				index: tip(f.fingertips.index)
			},
			palmScale: motion.palmScale,
			...pinch
		};
	}
	reset() {
		this.wrist = void 0;
		this.stable = void 0;
		this.filters.forEach((f) => f.reset());
		this.latch.interrupt();
	}
};
function selectHand(valid, side, tracker) {
	const candidates = valid.filter((h) => h.side === side);
	if (candidates.length > 1) return { ambiguous: true };
	if (tracker.latch.active && tracker.wrist) {
		const wrist = tracker.wrist;
		const ranked = valid.map((h) => ({
			h,
			d: Math.hypot(h.landmarks[0].x - wrist.x, h.landmarks[0].y - wrist.y)
		})).sort((a, b) => a.d - b.d);
		const ambiguous = ranked.length > 1 && Math.abs(ranked[0].d - ranked[1].d) < .045;
		const nearest = ranked[0];
		return {
			ambiguous,
			hand: !ambiguous && nearest?.d < CONFIG.identityRadius && nearest.h.side === side && nearest.h.score >= CONFIG.operatorScore ? nearest.h : void 0
		};
	}
	return {
		ambiguous: false,
		hand: candidates.find((h) => h.score >= CONFIG.operatorScore)
	};
}
var GestureEngine = class {
	operator = new SignalTracker();
	helper = new SignalTracker();
	missingSince;
	helperMissingSince;
	interrupted = false;
	palmSince;
	fistSince;
	closeArmed = true;
	menuArmed = true;
	reset() {
		this.operator.reset();
		this.helper.reset();
		this.palmSince = void 0;
		this.fistSince = void 0;
		this.closeArmed = true;
		this.missingSince = void 0;
		this.helperMissingSince = void 0;
		this.interrupted = false;
	}
	process(frame, aspect = 4 / 3) {
		const valid = frame.hands.filter((h) => h.score >= CONFIG.minimumScore && h.landmarks.length === 21 && h.landmarks.every((p) => Number.isFinite(p.x + p.y + p.z)));
		const { hand: op, ambiguous } = selectHand(valid, "Right", this.operator);
		const { hand: help } = selectHand(valid, "Left", this.helper);
		let interrupted = false, helperInterrupted = false;
		if (!op) {
			this.missingSince ??= frame.timestamp;
			if (frame.timestamp - this.missingSince >= CONFIG.lossMs && !this.interrupted) {
				this.operator.reset();
				this.interrupted = true;
				interrupted = true;
			}
		} else {
			if (this.missingSince !== void 0 && frame.timestamp - this.missingSince >= CONFIG.lossMs && !this.interrupted) {
				this.operator.reset();
				interrupted = true;
			}
			this.missingSince = void 0;
			this.interrupted = false;
		}
		if (!help) this.helperMissingSince ??= frame.timestamp;
		if (this.helperMissingSince !== void 0 && frame.timestamp - this.helperMissingSince >= CONFIG.lossMs) {
			if (this.helper.latch.active) helperInterrupted = true;
			this.helper.reset();
		}
		if (help) this.helperMissingSince = void 0;
		const operator = op ? this.operator.update(op, frame.timestamp, aspect) : void 0;
		const helper = help ? this.helper.update(help, frame.timestamp, aspect) : void 0;
		let menuRequested = false;
		if (helper?.openPalm && !helper.pinching && !operator?.pinching) {
			this.palmSince ??= frame.timestamp;
			if (this.menuArmed && frame.timestamp - this.palmSince >= CONFIG.menuHoldMs) {
				menuRequested = true;
				this.menuArmed = false;
			}
		} else {
			this.palmSince = void 0;
			this.menuArmed = true;
		}
		let menuCloseRequested = false;
		if (helper?.closedFist) {
			this.fistSince ??= frame.timestamp;
			if (this.closeArmed && frame.timestamp - this.fistSince >= CONFIG.menuCloseHoldMs) {
				menuCloseRequested = true;
				this.closeArmed = false;
			}
		} else {
			this.fistSince = void 0;
			this.closeArmed = true;
		}
		return {
			timestamp: frame.timestamp,
			operator,
			helper,
			menuRequested,
			menuCloseRequested,
			interrupted,
			helperInterrupted,
			ambiguous
		};
	}
};
//#endregion
//#region src/gestures/number-mode.ts
var NUMBER_CONFIG = {
	holdMs: 1e3,
	lossMs: 200
};
var NUMBER_MODES = {
	1: "move",
	2: "height",
	3: "scale",
	4: "rotate"
};
var distance$1 = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
function validHand(hand) {
	return hand.score >= CONFIG.operatorScore && hand.landmarks.length === 21 && hand.landmarks.every((p) => Number.isFinite(p.x + p.y + p.z));
}
function classifyLeftNumber(hand, aspect = 4 / 3) {
	if (hand.side !== "Left" || !validHand(hand)) return null;
	const p = hand.landmarks.map((v) => [
		v.x * aspect,
		v.y,
		v.z * aspect
	]);
	const palm = distance$1(p[0], p[9]);
	if (palm < 1e-5) return null;
	const states = [
		5,
		9,
		13,
		17
	].map((mcp) => {
		const pip = mcp + 1, dip = mcp + 2, tip = mcp + 3;
		const cosine = (a, b) => {
			const lengths = Math.hypot(...a) * Math.hypot(...b);
			return lengths < palm * palm * .001 ? null : a.reduce((sum, n, i) => sum + n * b[i], 0) / lengths;
		};
		const proximal = p[pip].map((n, i) => n - p[mcp][i]);
		const middle = p[dip].map((n, i) => n - p[pip][i]);
		const distal = p[tip].map((n, i) => n - p[dip][i]);
		const pipAngle = cosine(proximal, middle), dipAngle = cosine(middle, distal);
		if (pipAngle === null || dipAngle === null) return null;
		const reach = distance$1(p[tip], p[0]) / Math.max(1e-5, distance$1(p[pip], p[0]));
		if (pipAngle > .55 && dipAngle > .55 && reach > 1.1) return true;
		if (reach < .98 || (pipAngle < .45 || dipAngle < .35) && reach < 1.08) return false;
		return null;
	});
	if (states[0] !== true && states.slice(1).every((v) => v === true) && distance$1(p[4], p[8]) / palm < CONFIG.pinchEnter) return 3;
	if (states.some((v) => v === null)) return null;
	const pattern = states.map((v) => v ? "1" : "0").join("");
	const thumbFolded = distance$1(p[4], p[9]) / palm < .8;
	return pattern === "1000" ? 1 : pattern === "1100" ? 2 : pattern === "1110" ? 3 : pattern === "1111" && thumbFolded ? 4 : null;
}
var NumberModeSelector = class {
	feedback = {
		detected: false,
		digit: null,
		progress: 0,
		phase: "missing"
	};
	get state() {
		return { ...this.feedback };
	}
	elapsed = /* @__PURE__ */ new Map();
	previous = null;
	wrist = null;
	reset() {
		this.elapsed.clear();
		this.previous = null;
		this.wrist = null;
		this.feedback = {
			detected: false,
			digit: null,
			progress: 0,
			phase: "missing"
		};
	}
	process(frame, aspect, allowed, currentMode) {
		const candidates = frame.hands.filter((h) => h.side === "Left");
		const left = candidates.length === 1 && validHand(candidates[0]) ? candidates[0] : void 0;
		const digit = left ? classifyLeftNumber(left, aspect) : null;
		const time = frame.timestamp;
		if (!allowed || !Number.isFinite(time)) {
			this.reset();
			this.feedback = {
				detected: !!left,
				digit,
				progress: 0,
				phase: "blocked"
			};
			return null;
		}
		const wrist = left?.landmarks[0];
		if (this.previous !== null && (time < this.previous || time - this.previous >= NUMBER_CONFIG.lossMs) || wrist && this.wrist && Math.hypot(wrist.x - this.wrist.x, wrist.y - this.wrist.y) > CONFIG.identityRadius) this.reset();
		if (wrist) this.wrist = wrist;
		const dt = time - (this.previous ?? time);
		this.previous = time;
		if (this.feedback.phase === "selected" && digit === this.feedback.digit && (!currentMode || digit && NUMBER_MODES[digit] === currentMode)) return null;
		const advancing = digit && NUMBER_MODES[digit] !== currentMode ? digit : null;
		for (const [mode, elapsed] of this.elapsed) {
			if (mode === advancing) continue;
			if (elapsed <= dt || NUMBER_MODES[mode] === currentMode) this.elapsed.delete(mode);
			else this.elapsed.set(mode, elapsed - dt);
		}
		if (advancing) this.elapsed.set(advancing, (this.elapsed.get(advancing) ?? 0) + dt);
		const previous = this.feedback.digit;
		const candidate = advancing ?? (previous && this.elapsed.has(previous) ? previous : null);
		if (!candidate && digit && NUMBER_MODES[digit] === currentMode) {
			this.feedback = {
				detected: true,
				digit,
				progress: 0,
				phase: "selected"
			};
			return null;
		}
		const progress = candidate ? Math.min(1, (this.elapsed.get(candidate) ?? 0) / NUMBER_CONFIG.holdMs) : 0;
		if (progress === 1) this.elapsed.clear();
		this.feedback = {
			detected: !!left,
			digit: candidate,
			progress,
			...progress && candidate !== digit ? { retreating: true } : {},
			phase: progress === 1 ? "selected" : candidate ? "confirming" : left ? "pose" : candidates.length > 1 ? "ambiguous" : candidates.length ? "uncertain" : "missing"
		};
		return progress === 1 ? candidate : null;
	}
};
//#endregion
//#region src/gestures/observe-pinch.ts
var ObservationRecognizer = class {
	latch = new PinchLatch();
	action = null;
	needsOpen = true;
	filters = [new OneEuroFilter(), new OneEuroFilter()];
	stable;
	wrist;
	missingSince = null;
	lastTime = null;
	reset() {
		this.latch.interrupt();
		this.action = null;
		this.needsOpen = true;
		this.filters.forEach((f) => f.reset());
		this.stable = void 0;
		this.wrist = void 0;
		this.missingSince = null;
		this.lastTime = null;
	}
	process(frame, aspect = 4 / 3) {
		const valid = frame.hands.filter(validHand);
		const candidates = frame.hands.filter((h) => h.side === "Right");
		let right = candidates.length === 1 && validHand(candidates[0]) ? candidates[0] : void 0;
		if (right && this.latch.active && this.wrist) {
			const ranked = valid.map((h) => ({
				hand: h,
				distance: Math.hypot(h.landmarks[0].x - this.wrist.x, h.landmarks[0].y - this.wrist.y)
			})).sort((a, b) => a.distance - b.distance);
			if (!ranked[0] || ranked[0].hand !== right || ranked[0].distance >= CONFIG.identityRadius || ranked[1] && Math.abs(ranked[1].distance - ranked[0].distance) < .045) right = void 0;
		}
		const gap = this.lastTime !== null && frame.timestamp - this.lastTime >= CONFIG.lossMs;
		this.lastTime = frame.timestamp;
		if (!right) {
			this.missingSince ??= frame.timestamp;
			if (gap || frame.timestamp - this.missingSince >= CONFIG.lossMs) {
				this.reset();
				return { interrupted: true };
			}
			return { interrupted: false };
		}
		if (gap || this.missingSince !== null && frame.timestamp - this.missingSince >= CONFIG.lossMs) {
			this.reset();
			return { interrupted: true };
		}
		this.missingSince = null;
		this.wrist = right.landmarks[0];
		const f = features(right, aspect);
		const points = right.landmarks.map((p) => ({
			x: p.x * aspect,
			y: p.y,
			z: p.z * aspect
		}));
		const dist = (a, b) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y, points[a].z - points[b].z);
		const scale = (dist(0, 5) + dist(0, 9) + dist(0, 17)) / 3;
		const triple = Math.max(dist(4, 8), dist(4, 12), dist(8, 12)) / Math.max(1e-6, scale);
		if (this.needsOpen) {
			if (f.pinchRatio >= CONFIG.pinchExit) {
				this.needsOpen = false;
				this.latch.update(f.pinchRatio, frame.timestamp);
			}
		} else if (!this.action && f.pinchRatio < CONFIG.pinchEnter) this.action = triple < CONFIG.pinchEnter ? "pan" : "orbit";
		const action = this.action ?? "orbit";
		const ratio = this.needsOpen ? Math.max(f.pinchRatio, CONFIG.pinchExit) : action === "pan" ? triple : f.pinchRatio;
		const pinch = this.latch.update(ratio, frame.timestamp);
		const pointer = pinch.releasing && this.stable ? this.stable : {
			x: this.filters[0].update(f.pointer.x, frame.timestamp),
			y: this.filters[1].update(f.pointer.y, frame.timestamp)
		};
		this.stable = pointer;
		if (pinch.ended) {
			this.action = null;
			this.needsOpen = true;
			this.latch.interrupt();
		}
		if (!pinch.pinching && !pinch.releasing && f.pinchRatio >= CONFIG.pinchExit) this.action = null;
		return {
			interrupted: false,
			operator: {
				...f,
				...pinch,
				pointer,
				action
			}
		};
	}
};
//#endregion
//#region src/gestures/thumb-confirm.ts
var THUMB_CONFIRM = {
	holdMs: 1e3,
	releaseMs: 150,
	reverseRate: 2,
	lossMs: 200
};
var length = (v) => Math.hypot(...v);
var subtract = (a, b) => a.map((v, i) => v - b[i]);
var distance = (a, b) => length(subtract(a, b));
var cosine = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0) / Math.max(1e-10, length(a) * length(b));
function isRightThumbsUp(hand, aspect = 4 / 3) {
	if (hand.side !== "Right" || !validHand(hand) || !Number.isFinite(aspect) || aspect <= 0) return false;
	const p = hand.landmarks.map((v) => [
		v.x * aspect,
		v.y,
		v.z * aspect
	]);
	const palm = (distance(p[0], p[5]) + distance(p[0], p[9]) + distance(p[0], p[17])) / 3;
	if (palm < 1e-5) return false;
	const folded = [
		5,
		9,
		13,
		17
	].every((mcp) => {
		const proximal = subtract(p[mcp + 1], p[mcp]);
		const middle = subtract(p[mcp + 2], p[mcp + 1]);
		const distal = subtract(p[mcp + 3], p[mcp + 2]);
		if ([
			proximal,
			middle,
			distal
		].some((v) => length(v) < palm * .04)) return false;
		const reach = distance(p[mcp + 3], p[0]) / Math.max(1e-5, distance(p[mcp + 1], p[0]));
		return reach < .98 || (cosine(proximal, middle) < .45 || cosine(middle, distal) < .35) && reach < 1.08;
	});
	const proximal = subtract(p[3], p[2]), distal = subtract(p[4], p[3]), thumb = subtract(p[4], p[2]);
	return folded && length(proximal) > palm * .12 && length(distal) > palm * .12 && cosine(proximal, distal) > .65 && -thumb[1] > palm * .45 && -thumb[1] / length(thumb) > .72 && -distal[1] > palm * .08 && p[4][1] < Math.min(...[
		5,
		9,
		13,
		17
	].map((i) => p[i][1])) - palm * .12 && distance(p[4], p[8]) > palm * .5;
}
function isRightThumbsDown(hand, aspect = 4 / 3) {
	return isRightThumbsUp({
		...hand,
		landmarks: hand.landmarks.map((p) => ({
			...p,
			y: 1 - p.y
		}))
	}, aspect);
}
var ThumbConfirmSelector = class {
	direction;
	feedback = {
		phase: "missing",
		progress: 0
	};
	constructor(direction) {
		this.direction = direction;
	}
	get state() {
		return { ...this.feedback };
	}
	balance = 0;
	previous = null;
	preview = null;
	sentSign = 0;
	releaseSince = null;
	reset() {
		this.sentSign = 0;
		this.interrupt();
	}
	interrupt() {
		this.balance = 0;
		this.previous = null;
		this.preview = null;
		this.releaseSince = null;
		this.feedback = {
			phase: "missing",
			progress: 0
		};
	}
	process(frame, aspect, previewId, allowed = true, allowCancel = true) {
		const time = frame.timestamp;
		if (this.previous !== null && (time < this.previous || time - this.previous >= THUMB_CONFIRM.lossMs) || !Number.isFinite(time)) this.interrupt();
		const dt = this.preview === previewId ? time - (this.previous ?? time) : 0;
		this.previous = Number.isFinite(time) ? time : null;
		if (this.preview !== previewId) this.balance = 0;
		this.preview = previewId;
		const hands = frame.hands.filter((h) => h.side === "Right");
		const hand = hands.length === 1 && validHand(hands[0]) ? hands[0] : void 0;
		const sign = hand && isRightThumbsUp(hand, aspect) ? 1 : hand && isRightThumbsDown(hand, aspect) ? -1 : 0;
		if (this.sentSign) {
			if (hand && sign !== this.sentSign && Number.isFinite(time)) this.releaseSince ??= time;
			else this.releaseSince = null;
			if (this.releaseSince !== null && time - this.releaseSince >= THUMB_CONFIRM.releaseMs) {
				this.sentSign = 0;
				this.releaseSince = null;
				this.balance = 0;
			}
		}
		if (!previewId || !allowed || !Number.isFinite(time)) {
			this.balance = 0;
			this.preview = null;
			this.feedback = {
				phase: previewId ? "blocked" : "waiting",
				progress: 0
			};
			return null;
		}
		if (this.sentSign) {
			this.feedback = {
				phase: "sent",
				progress: 1,
				...this.sentSign < 0 ? { action: "cancel" } : {}
			};
			return null;
		}
		if (!allowCancel && this.balance < 0) this.balance = 0;
		const oldSign = Math.sign(this.balance);
		let remaining = dt;
		if (oldSign && oldSign !== sign) {
			const rate = sign ? THUMB_CONFIRM.reverseRate : 1;
			const spent = Math.min(remaining, Math.abs(this.balance) / rate);
			this.balance -= oldSign * spent * rate;
			remaining -= spent;
		}
		const canAccumulate = sign > 0 ? this.direction !== "down" : sign < 0 && allowCancel && this.direction !== "up";
		if (canAccumulate) this.balance += sign * remaining;
		const progress = Math.min(1, Math.abs(this.balance) / THUMB_CONFIRM.holdMs);
		this.feedback = {
			phase: progress === 1 ? "sent" : progress || canAccumulate ? "confirming" : hand ? "pose" : "missing",
			progress,
			...progress && Math.sign(this.balance) !== sign ? { retreating: true } : {},
			...this.balance < 0 || !this.balance && sign < 0 ? { action: "cancel" } : {}
		};
		if (progress < 1) return null;
		this.sentSign = Math.sign(this.balance);
		return previewId;
	}
};
//#endregion
//#region src/integration/runtime.ts
var GestureRuntime = class {
	video;
	callbacks;
	camera;
	tracker = new Tracker();
	gestures = new GestureEngine();
	numbers = new NumberModeSelector();
	thumb = new ThumbConfirmSelector();
	observation = new ObservationRecognizer();
	generation = 0;
	running = false;
	animation = 0;
	lastInference = 0;
	lastVideoTime = -1;
	lastResult = 0;
	stale = false;
	lastActivity = 0;
	recoveryUntil = 0;
	constructor(video, callbacks) {
		this.video = video;
		this.callbacks = callbacks;
		this.camera = new CameraSource(video);
		this.camera.onDisconnect = () => {
			this.stop();
			this.callbacks.error("摄像头已断开，请重新开启。");
		};
	}
	async start(device) {
		this.stop();
		const generation = this.generation;
		try {
			if (!navigator.mediaDevices?.getUserMedia) throw new Error("请使用 localhost 页面并允许摄像头权限。");
			this.tracker.onError = (error) => {
				this.stop();
				this.callbacks.error(error);
			};
			this.tracker.onFrame = (frame) => {
				if (!this.running || generation !== this.generation) return;
				const now = performance.now();
				this.checkActivity(now);
				if (document.hidden) {
					this.freeze();
					return;
				}
				if (this.recoveryUntil && frame.timestamp < this.recoveryUntil - CONFIG.lossMs) return;
				if (now - frame.timestamp > 250) {
					this.freeze();
					return;
				}
				this.lastResult = now;
				this.stale = false;
				this.recoveryUntil = 0;
				const aspect = this.video.videoWidth / Math.max(1, this.video.videoHeight);
				const gesture = this.gestures.process(frame, aspect);
				const observation = this.observation.process(frame, aspect);
				const rightHeld = frame.hands.some((h) => h.side === "Right" && validHand(h) && features(h, aspect).pinchRatio < CONFIG.pinchExit);
				const leftHeld = frame.hands.some((h) => h.side === "Left" && validHand(h) && features(h, aspect).pinchRatio < CONFIG.pinchExit);
				const left = frame.hands.filter((h) => h.side === "Left");
				const selectingThree = this.callbacks.canSwitch() && !rightHeld && !gesture.operator?.pinching && !gesture.operator?.releasing && left.length === 1 && leftHeld && classifyLeftNumber(left[0], aspect) === 3;
				if (selectingThree) {
					gesture.helper = void 0;
					gesture.helperInterrupted = true;
				}
				const target = this.callbacks.confirmationTarget();
				const safeRight = !!gesture.operator && !gesture.interrupted && !gesture.ambiguous;
				const decision = this.thumb.process(safeRight ? frame : {
					...frame,
					hands: []
				}, aspect, target.previewId, target.allowed && !rightHeld && !gesture.operator?.pinching && !gesture.operator?.releasing, target.allowCancel);
				const rightConfirmation = this.thumb.state;
				const placementCancellation = rightConfirmation.action === "cancel" ? decision : null;
				const placementConfirmation = rightConfirmation.action === "cancel" ? null : decision;
				const modeSelection = this.numbers.process(frame, aspect, this.callbacks.canSwitch() && !rightHeld && (!leftHeld || selectingThree) && rightConfirmation.phase !== "confirming" && !placementConfirmation && !placementCancellation, this.callbacks.currentMode?.());
				this.callbacks.frame({
					...gesture,
					observation,
					modeSelection,
					leftDetection: this.numbers.state,
					rightHeld,
					placementConfirmation,
					placementCancellation,
					rightConfirmation
				}, performance.timeOrigin + frame.timestamp, frame);
			};
			await this.tracker.start();
			if (generation !== this.generation) return false;
			if (!await this.camera.start(device) || generation !== this.generation) return false;
			this.gestures.reset();
			this.observation.reset();
			this.numbers.reset();
			this.thumb.reset();
			this.running = true;
			this.stale = false;
			this.lastResult = this.lastActivity = performance.now();
			this.recoveryUntil = 0;
			this.lastInference = 0;
			this.lastVideoTime = -1;
			this.animation = requestAnimationFrame(this.loop);
			return true;
		} catch (error) {
			if (generation !== this.generation) return false;
			this.stop();
			this.callbacks.error(error instanceof Error ? error.message : String(error));
			return false;
		}
	}
	interrupt(cancelPending = false, preserveNumbers = false) {
		this.gestures.reset();
		this.observation.reset();
		this.thumb.interrupt();
		if (!preserveNumbers) this.numbers.reset();
		this.callbacks.interrupted(cancelPending);
	}
	checkActivity(now) {
		const gap = now - this.lastActivity;
		this.lastActivity = now;
		if (this.recoveryUntil) {
			if (now >= this.recoveryUntil) this.freeze();
			return;
		}
		if (!this.stale && !document.hidden && gap > CONFIG.lossMs && now - this.lastResult <= 1e3) {
			this.recoveryUntil = now + CONFIG.lossMs;
			this.numbers.reset();
			this.thumb.interrupt();
			this.observation.reset();
		}
	}
	freeze() {
		this.recoveryUntil = 0;
		if (this.stale) return;
		this.stale = true;
		this.interrupt();
	}
	loop = () => {
		if (!this.running) return;
		const now = performance.now();
		this.checkActivity(now);
		if (!document.hidden && now - this.lastInference >= CONFIG.inferenceInterval && this.video.currentTime !== this.lastVideoTime) {
			this.lastInference = now;
			this.lastVideoTime = this.video.currentTime;
			this.tracker.detect(this.video, now);
		}
		if (document.hidden || !this.recoveryUntil && now - this.lastResult > CONFIG.lossMs) this.freeze();
		this.animation = requestAnimationFrame(this.loop);
	};
	stop() {
		const wasRunning = this.running;
		this.generation++;
		this.running = false;
		this.recoveryUntil = 0;
		cancelAnimationFrame(this.animation);
		this.tracker.stop();
		this.camera.stop();
		this.interrupt(wasRunning);
	}
};
//#endregion
//#region src/shared/hand-guide.ts
function showFingerGuide(hand) {
	const ratio = hand?.pinchRatio;
	return !!hand?.fingertips && typeof ratio === "number" && Number.isFinite(ratio) && ratio >= 0 && ratio < CONFIG.fingerGuideMaxRatio;
}
//#endregion
//#region src/integration/protocol.ts
function handPointer(signal) {
	const p = signal?.pointer;
	return p && Number.isFinite(p.x + p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 ? {
		u: p.x,
		v: p.y
	} : void 0;
}
function gesturePayload(frame) {
	const signal = (h) => {
		const p = handPointer(h);
		if (!h || !p) return void 0;
		const tip = (p) => ({
			u: Math.max(0, Math.min(1, p.x)),
			v: Math.max(0, Math.min(1, p.y))
		});
		return {
			...p,
			pinching: h.pinching,
			started: h.started,
			ended: h.ended,
			releasing: h.releasing ?? false,
			palmScale: h.palmScale,
			frontFacing: h.frontFacing,
			...typeof h.pinchRatio === "number" && Number.isFinite(h.pinchRatio) && h.pinchRatio >= 0 ? { pinchRatio: h.pinchRatio } : {},
			...showFingerGuide(h) && h.fingertips ? { fingertips: {
				thumb: tip(h.fingertips.thumb),
				index: tip(h.fingertips.index)
			} } : {}
		};
	};
	return {
		operator: signal(frame.operator),
		helper: signal(frame.helper),
		interrupted: frame.interrupted,
		helperInterrupted: frame.helperInterrupted ?? false,
		ambiguous: frame.ambiguous
	};
}
function observationPayload(frame) {
	const h = frame.operator, p = handPointer(h);
	return {
		operator: h && p ? {
			...p,
			pinching: h.pinching,
			started: h.started,
			ended: h.ended,
			releasing: h.releasing ?? false,
			observation: h.action
		} : void 0,
		helper: handPointer(frame.helper),
		interrupted: frame.interrupted,
		ambiguous: false
	};
}
//#endregion
//#region src/ui/hand-feedback.ts
var HAND_COLORS = {
	Right: "#c98248",
	Left: "#278f83"
};
var EDGES = [
	[0, 1],
	[1, 2],
	[2, 3],
	[3, 4],
	[0, 5],
	[5, 6],
	[6, 7],
	[7, 8],
	[5, 9],
	[9, 10],
	[10, 11],
	[11, 12],
	[9, 13],
	[13, 14],
	[14, 15],
	[15, 16],
	[13, 17],
	[0, 17],
	[17, 18],
	[18, 19],
	[19, 20]
];
function thumbFeedback(state) {
	if (state.retreating) return state.action === "cancel" ? "取消进度回退中" : "确认进度回退中";
	if (state.action === "cancel" && state.phase === "confirming") return `右手拇指向下 · 取消 ${Math.round(state.progress * 100)}%`;
	if (state.action === "cancel" && state.phase === "sent") return "已发送取消请求 · 恢复原位置";
	switch (state.phase) {
		case "missing": return "右手未识别 · 请将整只手放入画面";
		case "uncertain": return "右手判断不稳定 · 请让整只手清楚入画";
		case "ambiguous": return "右手身份不明确 · 请分开双手";
		case "waiting": return "先选择物品，调整后松手保留预览";
		case "blocked": return "请先结束拖动或缩放，等待放置检查";
		case "neutral": return "拇指向上确认，向下取消";
		case "confirming": return `右手竖拇指 · 确认 ${Math.round(state.progress * 100)}%`;
		case "sent": return "已发送放置确认 · 结果见房间提示";
		default: return "右手拇指向上确认、向下取消，四指收拢，保持 1 秒";
	}
}
function drawHandFeedback(canvas, frame, gesture, source, mode) {
	if (source?.videoWidth && source.videoHeight) {
		if (canvas.width !== source.videoWidth) canvas.width = source.videoWidth;
		if (canvas.height !== source.videoHeight) canvas.height = source.videoHeight;
	}
	const ctx = canvas.getContext("2d");
	const w = canvas.width, h = canvas.height;
	ctx.clearRect(0, 0, w, h);
	for (const hand of frame.hands) {
		if (hand.landmarks.length !== 21) continue;
		const color = HAND_COLORS[hand.side];
		const point = (i) => [(1 - hand.landmarks[i].x) * w, hand.landmarks[i].y * h];
		ctx.strokeStyle = ctx.fillStyle = color;
		ctx.lineWidth = 1.5;
		ctx.globalAlpha = .65;
		for (const [a, b] of EDGES) {
			ctx.beginPath();
			ctx.moveTo(...point(a));
			ctx.lineTo(...point(b));
			ctx.stroke();
		}
		for (let i = 0; i < 21; i++) {
			const [x, y] = point(i);
			ctx.beginPath();
			ctx.arc(x, y, 2.1, 0, Math.PI * 2);
			ctx.fill();
		}
		if (hand.side === "Left" && mode !== "scale") continue;
		const signal = hand.side === "Right" ? gesture.operator : gesture.helper;
		if (!showFingerGuide(signal)) continue;
		const [ax, ay] = point(4), [bx, by] = point(8);
		ctx.globalAlpha = .95;
		ctx.lineWidth = 2.5;
		ctx.beginPath();
		ctx.moveTo(ax, ay);
		ctx.lineTo(bx, by);
		ctx.stroke();
		for (const [x, y] of [[ax, ay], [bx, by]]) {
			ctx.beginPath();
			ctx.arc(x, y, 5, 0, Math.PI * 2);
			ctx.fill();
			ctx.strokeStyle = "#fff";
			ctx.lineWidth = 1.5;
			ctx.stroke();
		}
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.arc((ax + bx) / 2, (ay + by) / 2, signal?.pinching ? 6 : 4, 0, Math.PI * 2);
		if (signal?.pinching) ctx.fill();
		else ctx.stroke();
	}
	ctx.globalAlpha = 1;
}
//#endregion
export { GestureRuntime, drawHandFeedback, gesturePayload, observationPayload, setVisionBase, thumbFeedback };
