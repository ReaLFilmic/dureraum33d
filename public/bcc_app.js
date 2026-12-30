// bcc_app.js — 부산 영화의전당 독립 3D 뷰어 (Vercel Standalone)
import * as THREE from "/watchroom/vendor/three/build/three.module.js";
import { install as installBcc } from "/watchroom/chunks/arch_bcc.js";

const EYE_STAND = 1.62;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function makeCanvasTex(size, drawFn, { repeat = [1, 1], color = true, aniso = 8, w = null, h = null } = {}) {
  const c = document.createElement("canvas");
  c.width = w || size;
  c.height = h || size;
  drawFn(c.getContext("2d"), c.width, c.height);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = aniso;
  if (color) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function bccFloorY(px, pz) {
  if (Math.abs(px) <= 29.2 && pz >= 11.4 && pz <= 30.2) {
    if (pz <= 25.5) return 1.05 + ((pz - 11.4) / 14.1) * 1.65;
    return 2.70 + Math.min(1, (pz - 25.5) / 4.7) * 1.44;
  }
  return 1.05;
}

class BccStandaloneViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 760;
    this.pal = { bcc: true };
    this.bccTime = "night";
    this.wonderLights = [];
    this.wonderFadeMats = [];
    this._bccWalkEntries = null;
    this._bccFootY = 1.05;
    this._forceDimSync = true;
    this.videoPlaying = false;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isMobile, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this._gpuMaxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.maxAniso = this.isMobile ? 2 : Math.min(12, this._gpuMaxAniso);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b1220, 0.0011);

    this.camera = new THREE.PerspectiveCamera(this.isMobile ? 64 : 58, window.innerWidth / window.innerHeight, 0.15, 520);

    // 주 조명 (BIFF 야경 ↔ 부산 낮 실시간 연동)
    this.ambient = new THREE.AmbientLight(0xffffff, 0.24);
    this.hemi = new THREE.HemisphereLight(0x6c8ec2, 0x281e24, 0.44);
    this.dirLight = new THREE.DirectionalLight(0xffdfc4, 0.72);
    this.dirLight.position.set(-42, 68, 38);
    this.scene.add(this.ambient, this.hemi, this.dirLight);

    // 야외극장 28m 초대형 메인 스크린 (대기 타이틀 + MP4/WebM 실시간 상영)
    this._buildOutdoorScreen();

    // 플레이어 상태 (BIFF 야외극장 객석 중앙 스폰)
    this.me = { x: 0, z: 19.2, yaw: 0, pitch: 0.05, jy: 0, vy: 0 };
    this._bccFootY = bccFloorY(this.me.x, this.me.z);
    this.baseCamY = this._bccFootY + EYE_STAND;
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.mobSprint = false;
    this.fpsLook = false;

    // arch_bcc.js 설치 및 실행
    this._buildBccArchitecture();
    this._syncMoodLights();
    this._bindControls();

    this._lastT = performance.now();
    this._raf = requestAnimationFrame((t) => this._tick(t));
  }

  _buildOutdoorScreen() {
    const standbyTex = makeCanvasTex(1280, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "#090c14"); g.addColorStop(0.5, "#111624"); g.addColorStop(1, "#180d16");
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.strokeStyle = "rgba(255,255,255,0.12)"; c.lineWidth = 4; c.strokeRect(24, 24, w - 48, h - 48);
      c.fillStyle = "#e11d48";
      c.font = "800 28px 'Pretendard', sans-serif";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("BUSAN INTERNATIONAL FILM FESTIVAL · OUTDOOR THEATER", w / 2, h * 0.36);
      c.fillStyle = "#ffffff";
      c.font = "900 92px 'Pretendard', sans-serif";
      c.fillText("영화의전당", w / 2, h * 0.52);
      c.fillStyle = "rgba(255,255,255,0.62)";
      c.font = "500 26px 'Pretendard', sans-serif";
      c.fillText("우측 상단 「영상 재생」으로 야외극장 스크린에서 영상을 감상할 수 있습니다", w / 2, h * 0.68);
    }, { w: 1280, h: 615, color: true, aniso: this.maxAniso });
    standbyTex.wrapS = standbyTex.wrapT = THREE.ClampToEdgeWrapping;
    this.standbyTex = standbyTex;

    this.screenMat = new THREE.MeshBasicMaterial({ map: standbyTex, fog: false });
    this.screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(28.0, 13.45), this.screenMat);
    this.screenMesh.position.set(0, 10.60, -24.10);
    this.scene.add(this.screenMesh);

    this.videoEl = document.createElement("video");
    this.videoEl.playsInline = true;
    this.videoEl.loop = false;
    this.videoEl.crossOrigin = "anonymous";
    this.videoTex = null;
  }

  playVideoFile(file) {
    if (!file) return;
    if (this._vidUrl) URL.revokeObjectURL(this._vidUrl);
    this._vidUrl = URL.createObjectURL(file);
    this.videoEl.src = this._vidUrl;
    this.videoEl.play().catch(() => {});
    if (!this.videoTex) {
      this.videoTex = new THREE.VideoTexture(this.videoEl);
      this.videoTex.colorSpace = THREE.SRGBColorSpace;
      this.videoTex.minFilter = THREE.LinearFilter;
      this.videoTex.magFilter = THREE.LinearFilter;
    }
    this.screenMat.map = this.videoTex;
    this.screenMat.needsUpdate = true;
    this.videoPlaying = true;
    this._syncMoodLights();
  }

  stopVideo() {
    try { this.videoEl.pause(); this.videoEl.removeAttribute("src"); this.videoEl.load(); } catch (e) {}
    if (this._vidUrl) { URL.revokeObjectURL(this._vidUrl); this._vidUrl = ""; }
    this.screenMat.map = this.standbyTex;
    this.screenMat.needsUpdate = true;
    this.videoPlaying = false;
    this._syncMoodLights();
  }

  setTime(mode) {
    this.bccTime = (mode === "day") ? "day" : "night";
    if (typeof this._syncBccMood === "function") this._syncBccMood();
    this._syncMoodLights();
  }

  _syncMoodLights() {
    const isDay = this.bccTime === "day";
    const dim = this.videoPlaying ? 0.32 : 1.0;
    if (isDay) {
      this.ambient.intensity = 0.50 * (0.55 + 0.45 * dim);
      this.hemi.color.setHex(0xd8ecff);
      this.hemi.groundColor.setHex(0x6e6a64);
      this.hemi.intensity = 0.92 * (0.55 + 0.45 * dim);
      this.dirLight.color.setHex(0xfff4de);
      this.dirLight.intensity = 1.95 * (0.45 + 0.55 * dim);
      this.scene.fog.color.setHex(0xc6dcf0);
      this.scene.fog.density = 0.00085;
    } else {
      this.ambient.intensity = 0.24 * (0.35 + 0.65 * dim);
      this.hemi.color.setHex(0x6c8ec2);
      this.hemi.groundColor.setHex(0x281e24);
      this.hemi.intensity = 0.44 * (0.35 + 0.65 * dim);
      this.dirLight.color.setHex(0xffdfc4);
      this.dirLight.intensity = 0.72 * (0.30 + 0.70 * dim);
      this.scene.fog.color.setHex(0x0b1220);
      this.scene.fog.density = 0.0011;
    }
    for (const r of this.wonderLights) {
      r.l.intensity = r.base * (isDay ? 1.0 : (0.35 + 0.65 * dim));
    }
  }

  teleport(x, z, yaw = 0, pitch = 0.05) {
    this.me.x = clamp(x, -108, 108);
    this.me.z = clamp(z, -108, 108);
    this.me.yaw = yaw;
    this.me.pitch = pitch;
    this.me.jy = 0; this.me.vy = 0;
    const fbY = bccFloorY(this.me.x, this.me.z);
    this._bccFootY = (typeof this.sampleBccGroundY === "function")
      ? this.sampleBccGroundY(this.me.x, this.me.z, fbY)
      : fbY;
    this.baseCamY = this._bccFootY + EYE_STAND;
  }

  _bindControls() {
    window.addEventListener("resize", () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    });
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", " "].includes(k)) {
        this.keys.add(k);
        if (k === " " && this.me.jy <= 0.01) this.me.vy = 6.2;
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));

    // 마우스 더블클릭 → FPS 자유 시점(Pointer Lock) 전환 + ESC/더블클릭 해제
    const cv = this.canvas;
    const syncPointerLock = () => {
      const locked = (document.pointerLockElement === cv);
      if (this.fpsLook !== locked) {
        this.fpsLook = locked;
        document.body.classList.toggle("fps-look", locked);
        showToast(locked ? "마우스 자유 시점 켜짐 (ESC 또는 더블클릭으로 해제)" : "마우스 자유 시점 해제");
      }
    };
    document.addEventListener("pointerlockchange", syncPointerLock);
    cv.addEventListener("dblclick", (e) => {
      if (this.isMobile) return;
      e.preventDefault();
      if (document.pointerLockElement === cv) {
        try { document.exitPointerLock(); } catch (err) {}
      } else if (cv.requestPointerLock) {
        try { cv.requestPointerLock(); } catch (err) {}
      }
    });
    document.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement !== cv) return;
      const mx = clamp(e.movementX || 0, -160, 160);
      const my = clamp(e.movementY || 0, -160, 160);
      this.me.yaw -= mx * 0.0024;
      this.me.pitch = clamp(this.me.pitch - my * 0.0024, -1.28, 1.32);
    });

    // 마우스 드래그 & 터치 시점 회전 (멀티터치: 좌측 조이스틱 + 우측 시점 회전 동시 가능)
    let dragging = false, lastX = 0, lastY = 0, activePid = -1;
    cv.addEventListener("pointerdown", (e) => {
      if (document.pointerLockElement === cv) return;
      dragging = true; activePid = e.pointerId; lastX = e.clientX; lastY = e.clientY;
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    });
    cv.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== activePid || document.pointerLockElement === cv) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      const sens = (e.pointerType === "touch" || this.isMobile) ? 0.0052 : 0.0032;
      this.me.yaw -= dx * sens;
      this.me.pitch = clamp(this.me.pitch - dy * sens, -1.28, 1.32);
    });
    const endDrag = (e) => { if (e.pointerId === activePid) { dragging = false; activePid = -1; } };
    cv.addEventListener("pointerup", endDrag);
    cv.addEventListener("pointercancel", endDrag);

    // 모바일 가상 조이스틱 + 우측 점프/달리기 버튼
    const joy = document.getElementById("joy");
    const knob = document.getElementById("joyKnob");
    if (joy && knob) {
      let jPid = -1, cx = 0, cy = 0;
      const maxR = 42;
      const upd = (px, py) => {
        let dx = px - cx, dy = py - cy;
        const d = Math.hypot(dx, dy);
        if (d > maxR) { dx = dx / d * maxR; dy = dy / d * maxR; }
        knob.style.transform = `translate(${dx}px,${dy}px)`;
        this.joy.x = dx / maxR;
        this.joy.y = dy / maxR;
      };
      joy.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        e.preventDefault();
        jPid = e.pointerId;
        const r = joy.getBoundingClientRect();
        cx = r.left + r.width * 0.5; cy = r.top + r.height * 0.5;
        try { joy.setPointerCapture(e.pointerId); } catch (err) {}
        upd(e.clientX, e.clientY);
      });
      joy.addEventListener("pointermove", (e) => {
        if (e.pointerId === jPid) { e.preventDefault(); upd(e.clientX, e.clientY); }
      });
      const endJ = (e) => {
        if (e.pointerId !== jPid) return;
        jPid = -1; this.joy.x = 0; this.joy.y = 0; knob.style.transform = "";
      };
      joy.addEventListener("pointerup", endJ);
      joy.addEventListener("pointercancel", endJ);
    }

    const btnMobJump = document.getElementById("btnMobJump");
    if (btnMobJump) {
      btnMobJump.addEventListener("pointerdown", (e) => {
        e.stopPropagation(); e.preventDefault();
        if (this.me.jy <= 0.01) this.me.vy = 6.2;
      });
    }
    const btnMobSprint = document.getElementById("btnMobSprint");
    if (btnMobSprint) {
      btnMobSprint.addEventListener("pointerdown", (e) => {
        e.stopPropagation(); e.preventDefault();
        this.mobSprint = !this.mobSprint;
        btnMobSprint.classList.toggle("on", this.mobSprint);
      });
    }
  }

  _tick(now) {
    if (this.disposed) return;
    this._raf = requestAnimationFrame((t) => this._tick(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastT) / 1000));
    this._lastT = now;

    const k = this.keys, me = this.me;
    let fx = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
    let sx = (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0);
    if (k.has("arrowleft")) me.yaw += 2.0 * dt;
    if (k.has("arrowright")) me.yaw -= 2.0 * dt;
    fx += -this.joy.y;
    sx += this.joy.x;

    const len = Math.hypot(fx, sx);
    if (len > 0.05) {
      if (len > 1) { fx /= len; sx /= len; }
      const speed = (k.has("shift") || this.mobSprint) ? 18.0 : 8.5;
      const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
      me.x = clamp(me.x + (-sin * fx + cos * sx) * speed * dt, -108, 108);
      me.z = clamp(me.z + (-cos * fx - sin * sx) * speed * dt, -108, 108);
      if (typeof this.sampleBccGroundY === "function") {
        this._bccFootY = this.sampleBccGroundY(me.x, me.z, this._bccFootY);
      } else {
        this._bccFootY = bccFloorY(me.x, me.z);
      }
    }

    if (me.jy > 0 || me.vy > 0) {
      me.vy -= 16.0 * dt;
      me.jy += me.vy * dt;
      if (me.jy <= 0) { me.jy = 0; me.vy = 0; }
    }

    const eye = this._bccFootY + EYE_STAND;
    this.baseCamY += (eye - this.baseCamY) * (1 - Math.exp(-10 * dt));
    this.camera.position.set(me.x, this.baseCamY + me.jy, me.z);
    this.camera.rotation.set(me.pitch, me.yaw, 0, "YXZ");

    if (this._bcc && this._bcc.skyUniforms) this._bcc.skyUniforms.uTime.value += dt;
    if (this._forceDimSync) { this._forceDimSync = false; this._syncMoodLights(); }

    this.renderer.render(this.scene, this.camera);
  }
}

let _toastT = 0;
function showToast(msg, ms = 2400) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(_toastT);
  _toastT = setTimeout(() => el.classList.remove("on"), ms);
}

installBcc(BccStandaloneViewer, {
  _pbrLoader: new THREE.TextureLoader(),
  makeCanvasTex,
  bccFloorY,
});

const app = new BccStandaloneViewer(document.getElementById("cv"));

// 가상 조이스틱 토글 버튼 (모바일은 자동 표시, 태블릿/PC에서도 켜기 가능)
const btnJoyToggle = document.getElementById("btnJoyToggle");
if (btnJoyToggle) {
  if (app.isMobile) {
    document.body.classList.add("show-mctrl");
    btnJoyToggle.classList.add("on");
  }
  btnJoyToggle.addEventListener("click", () => {
    const on = document.body.classList.toggle("show-mctrl");
    btnJoyToggle.classList.toggle("on", on);
  });
}

// 상단 텔레포트 · 낮/밤 · 영상 재생 UI
const TP = {
  theater: [0, 19.2, 0, 0.05],
  plaza:   [-38.0, -40.0, -0.72, 0.14],
  esc:     [-51.5, -45.5, 0.78, 0.08],
  poster:  [-33.3, -61.5, 0.0, 0.02],
};
document.querySelectorAll("[data-tp]").forEach((b) => {
  b.addEventListener("click", () => {
    const p = TP[b.dataset.tp];
    if (p) app.teleport(p[0], p[1], p[2], p[3]);
  });
});

const btnTime = document.getElementById("btnTime");
btnTime.addEventListener("click", () => {
  const next = app.bccTime === "day" ? "night" : "day";
  app.setTime(next);
  btnTime.textContent = next === "day" ? "부산 낮" : "BIFF 야경";
  btnTime.classList.toggle("on", next === "day");
});

const vidFile = document.getElementById("vidFile");
const vidBar = document.getElementById("vidBar");
const btnPlayPause = document.getElementById("btnPlayPause");
const btnMute = document.getElementById("btnMute");
document.getElementById("btnVideo").addEventListener("click", () => vidFile.click());
vidFile.addEventListener("change", () => {
  const f = vidFile.files && vidFile.files[0];
  if (!f) return;
  app.playVideoFile(f);
  app.teleport(0, 19.2, 0, 0.06);
  vidBar.hidden = false;
  btnPlayPause.textContent = "일시정지";
});
btnPlayPause.addEventListener("click", () => {
  if (app.videoEl.paused) { app.videoEl.play().catch(() => {}); btnPlayPause.textContent = "일시정지"; }
  else { app.videoEl.pause(); btnPlayPause.textContent = "재생"; }
});
btnMute.addEventListener("click", () => {
  app.videoEl.muted = !app.videoEl.muted;
  btnMute.textContent = app.videoEl.muted ? "음소거 해제" : "음소거";
});
document.getElementById("btnStopVid").addEventListener("click", () => {
  app.stopVideo();
  vidBar.hidden = true;
  vidFile.value = "";
});
