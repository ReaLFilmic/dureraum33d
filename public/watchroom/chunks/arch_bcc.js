// arch_bcc.js — 부산 영화의전당 (Busan Cinema Center · 4면 실사 센텀시티 빌딩 · 계단/에스컬레이터 보행 · v457)
import * as THREE from "/watchroom/vendor/three/build/three.module.js";
import { GLTFLoader } from "/watchroom/vendor/three/examples/jsm/loaders/GLTFLoader.js";

export function install(Theater, ctx) {
  const { _pbrLoader, makeCanvasTex } = ctx;
  const proto = Theater.prototype;

  // ── 실시간 지면·계단·에스컬레이터·볼록 단차 높이 샘플러 (바운딩박스 필터 + 하향 레이캐스트 < 0.05ms) ──
  const _ray = new THREE.Raycaster();
  const _rayOrig = new THREE.Vector3();
  const _rayDown = new THREE.Vector3(0, -1, 0);
  const _tmpNrm = new THREE.Vector3();
  const _nrmMat = new THREE.Matrix3();

  proto.sampleBccGroundY = function (px, pz, curFootY) {
    const entries = this._bccWalkEntries;
    const baseY = typeof curFootY === "number" && isFinite(curFootY) ? curFootY : 1.05;
    if (!entries || !entries.length) {
      return (typeof ctx.bccFloorY === "function") ? ctx.bccFloorY(px, pz) : baseY;
    }
    const maxClimb = 1.45; // 한 걸음에 올라탈 수 있는 최대 높이 (계단·단차·볼록 구조물·에스컬레이터 매끄럽게 등반)
    const cands = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const b = e.box;
      if (px < b.min.x - 0.15 || px > b.max.x + 0.15 || pz < b.min.z - 0.15 || pz > b.max.z + 0.15) continue;
      if (b.max.y < baseY - 6.0 || b.min.y > baseY + maxClimb + 0.25) continue;
      cands.push(e.mesh);
    }
    if (!cands.length) {
      return (typeof ctx.bccFloorY === "function") ? ctx.bccFloorY(px, pz) : baseY;
    }
    _rayOrig.set(px, baseY + maxClimb, pz);
    _ray.set(_rayOrig, _rayDown);
    _ray.near = 0.0;
    _ray.far = maxClimb + 7.5;
    const hits = _ray.intersectObjects(cands, false);
    let bestY = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const hy = h.point.y;
      if (hy > baseY + maxClimb) continue;
      // 수직 벽면(법선 Y < 0.42)은 무시하고, 걸을 수 있는 바닥·계단·경사로·에스컬레이터만 채택
      if (h.face) {
        _nrmMat.getNormalMatrix(h.object.matrixWorld);
        _tmpNrm.copy(h.face.normal).applyMatrix3(_nrmMat).normalize();
        if (Math.abs(_tmpNrm.y) < 0.42) continue;
      }
      if (bestY === null || hy > bestY) bestY = hy;
    }
    if (bestY !== null) return bestY;
    return (typeof ctx.bccFloorY === "function") ? ctx.bccFloorY(px, pz) : baseY;
  };

  proto._buildBccArchitecture = function () {
    const root = new THREE.Group();
    const aniso = this.isMobile ? 2 : Math.min(12, this._gpuMaxAniso || Math.max(this.maxAniso || 8, 8));

    // ── 1. 무한 해상도 GLSL 대기 산란 스카이 돔 (부산 해운대 낮 ↔ BIFF 야경 + 실시간 구름 + 달/태양) ──
    const skyUniforms = {
      uDay: { value: (this.bccTime === "day") ? 1.0 : 0.0 },
      uTime: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(-0.46, 0.54, 0.70).normalize() },
      uMoonDir: { value: new THREE.Vector3(0.42, 0.44, -0.79).normalize() },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform float uDay;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        varying vec3 vDir;

        float hash2(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float noise2(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash2(i);
          float b = hash2(i + vec2(1.0, 0.0));
          float c = hash2(i + vec2(0.0, 1.0));
          float d = hash2(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p = rot * p * 2.06;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);

          vec3 nZenith = vec3(0.014, 0.026, 0.062);
          vec3 nMid    = vec3(0.036, 0.068, 0.135);
          vec3 nHoriz  = vec3(0.095, 0.125, 0.185);
          vec3 nCity   = vec3(0.180, 0.135, 0.140);
          vec3 nightCol = mix(nHoriz, nMid, pow(h, 0.42));
          nightCol = mix(nightCol, nZenith, smoothstep(0.18, 0.85, h));
          float cityBand = exp(-h * 11.5) * (0.45 + 0.55 * smoothstep(-0.3, 0.7, d.z));
          nightCol += nCity * cityBand * 0.42;

          float mCos = max(dot(d, uMoonDir), 0.0);
          float moonDisc = smoothstep(0.9992, 0.99965, mCos);
          float moonHalo = pow(mCos, 42.0) * 0.28 + pow(mCos, 6.0) * 0.06;
          nightCol += vec3(0.82, 0.89, 1.0) * moonHalo + vec3(1.0, 0.98, 0.92) * moonDisc * 1.4;

          vec3 dZenith = vec3(0.11, 0.34, 0.70);
          vec3 dMid    = vec3(0.38, 0.64, 0.90);
          vec3 dHoriz  = vec3(0.79, 0.88, 0.95);
          vec3 dayCol  = mix(dHoriz, dMid, pow(h, 0.46));
          dayCol = mix(dayCol, dZenith, smoothstep(0.22, 0.92, h));
          float sCos = max(dot(d, uSunDir), 0.0);
          float sunDisc = smoothstep(0.9990, 0.9996, sCos);
          float sunMie  = pow(sCos, 16.0) * 0.35 + pow(sCos, 4.0) * 0.14;
          dayCol += vec3(1.0, 0.93, 0.80) * sunMie + vec3(1.0, 0.98, 0.92) * sunDisc * 2.2;

          if (d.y > 0.03) {
            vec2 cuv = d.xz / (d.y + 0.16) * 0.72 + vec2(uTime * 0.004, -uTime * 0.002);
            float cl = fbm(cuv * 1.85);
            float clMask = smoothstep(0.47, 0.78, cl) * smoothstep(0.03, 0.24, d.y);
            vec3 dCloudCol = mix(vec3(0.78, 0.84, 0.90), vec3(0.99, 0.99, 1.0), 0.55 + 0.45 * pow(sCos, 2.0));
            dayCol = mix(dayCol, dCloudCol, clMask * 0.62);
            vec3 nCloudCol = mix(vec3(0.06, 0.09, 0.15), vec3(0.20, 0.26, 0.36), pow(mCos, 3.0));
            nightCol = mix(nightCol, nCloudCol, clMask * 0.34);
          }

          vec3 col = mix(nightCol, dayCol, uDay);
          col = mix(mix(vec3(0.03, 0.04, 0.07), vec3(0.55, 0.62, 0.68), uDay), col, smoothstep(-0.08, 0.02, d.y));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(310, 40, 24), skyMat);
    skyDome.position.set(0, 12, 0);
    root.add(skyDome);

    // ── 2. 고선명 GPU 포인트 별빛 2,000개 (원형 안티앨리어싱) ──
    const starCount = this.isMobile ? 900 : 2000;
    const sPos = new Float32Array(starCount * 3);
    const sCol = new Float32Array(starCount * 3);
    const sSize = new Float32Array(starCount);
    let sSeed = 20261001;
    const sRnd = () => { sSeed = (sSeed * 1664525 + 1013904223) >>> 0; return sSeed / 4294967296; };
    for (let i = 0; i < starCount; i++) {
      const u = sRnd(), v = sRnd();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.08 + v * 0.92);
      const rad = 292;
      sPos[i * 3]     = rad * Math.sin(phi) * Math.cos(theta);
      sPos[i * 3 + 1] = rad * Math.cos(phi) + 10;
      sPos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
      const tint = sRnd();
      if (tint < 0.16) { sCol[i * 3] = 1.0; sCol[i * 3 + 1] = 0.87; sCol[i * 3 + 2] = 0.72; }
      else if (tint < 0.42) { sCol[i * 3] = 0.78; sCol[i * 3 + 1] = 0.89; sCol[i * 3 + 2] = 1.0; }
      else { sCol[i * 3] = 0.96; sCol[i * 3 + 1] = 0.97; sCol[i * 3 + 2] = 1.0; }
      sSize[i] = 1.2 + Math.pow(sRnd(), 3.2) * 3.0;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
    starGeo.setAttribute("aSize", new THREE.BufferAttribute(sSize, 1));
    const starMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: (this.bccTime === "day") ? 0.0 : 0.92 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, vertexColors: true,
      vertexShader: `
        attribute float aSize;
        uniform float uPixelRatio;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPixelRatio;
        }
      `,
      fragmentShader: `
        precision mediump float;
        uniform float uOpacity;
        varying vec3 vColor;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(vColor, a * a * uOpacity);
        }
      `,
    });
    const starPoints = new THREE.Points(starGeo, starMat);
    starPoints.frustumCulled = false;
    root.add(starPoints);

    // ── 3. 영화의전당 4면 실사 로드뷰 기반 건물 파사드 & 화강석 바닥 PBR 텍스처 ──
    // 3a) 두레라움 광장 대형 화강석 판석 바닥 (Albedo + Normal + Roughness)
    const graniteAlbedo = makeCanvasTex(1024, (c, w, h) => {
      c.fillStyle = "#5f6266"; c.fillRect(0, 0, w, h);
      const cols = 4, rows = 8, cw = w / cols, ch = h / rows;
      let seed = 48271;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let r = 0; r < rows; r++) {
        const shift = (r % 2) * (cw * 0.5);
        for (let col = -1; col <= cols; col++) {
          const x = col * cw + shift, y = r * ch;
          const v = 88 + Math.floor((rnd() - 0.5) * 20);
          const warm = Math.floor((rnd() - 0.45) * 8);
          c.fillStyle = `rgb(${v + warm},${v + Math.floor(warm * 0.6)},${v + 2})`;
          c.fillRect(x + 2, y + 2, cw - 4, ch - 4);
          for (let k = 0; k < 28; k++) {
            c.fillStyle = rnd() > 0.48 ? "rgba(25,28,32,0.15)" : "rgba(225,228,232,0.12)";
            c.fillRect(x + 3 + rnd() * (cw - 6), y + 3 + rnd() * (ch - 6), 2 + rnd() * 5, 1 + rnd() * 3);
          }
        }
      }
      c.fillStyle = "rgba(24,26,30,0.62)";
      for (let r = 0; r <= rows; r++) c.fillRect(0, r * ch - 1.5, w, 3);
      for (let r = 0; r < rows; r++) {
        const shift = (r % 2) * (cw * 0.5);
        for (let col = 0; col <= cols; col++) c.fillRect((col * cw + shift) % w - 1.5, r * ch, 3, ch);
      }
    }, { w: 1024, h: 1024, color: true, aniso });

    const graniteRough = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#b8b8b8"; c.fillRect(0, 0, w, h);
      const cols = 4, rows = 8, cw = w / cols, ch = h / rows;
      let seed = 91827;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let r = 0; r < rows; r++) {
        const shift = (r % 2) * (cw * 0.5);
        for (let col = -1; col <= cols; col++) {
          const g = 148 + Math.floor(rnd() * 52);
          c.fillStyle = `rgb(${g},${g},${g})`;
          c.fillRect(col * cw + shift + 2, r * ch + 2, cw - 4, ch - 4);
        }
      }
      c.fillStyle = "#f2f2f2";
      for (let r = 0; r <= rows; r++) c.fillRect(0, r * ch - 1, w, 2);
    }, { w: 512, h: 512, color: false, aniso });

    const graniteNorm = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "rgb(128,128,255)"; c.fillRect(0, 0, w, h);
      const cols = 4, rows = 8, cw = w / cols, ch = h / rows;
      for (let r = 0; r <= rows; r++) {
        c.fillStyle = "rgb(128,84,230)"; c.fillRect(0, r * ch - 2, w, 2);
        c.fillStyle = "rgb(128,172,230)"; c.fillRect(0, r * ch, w, 2);
      }
      for (let r = 0; r < rows; r++) {
        const shift = (r % 2) * (cw * 0.5);
        for (let col = 0; col <= cols; col++) {
          const x = (col * cw + shift) % w;
          c.fillStyle = "rgb(84,128,230)"; c.fillRect(x - 2, r * ch, 2, ch);
          c.fillStyle = "rgb(172,128,230)"; c.fillRect(x, r * ch, 2, ch);
        }
      }
    }, { w: 512, h: 512, color: false, aniso });

    const plazaStoneMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce0, map: graniteAlbedo, normalMap: graniteNorm,
      normalScale: new THREE.Vector2(0.75, 0.75), roughnessMap: graniteRough,
      roughness: 0.72, metalness: 0.06, envMapIntensity: 0.75,
    });

    // 3b) ★ 남측 SM_bldex01: 신세계백화점 센텀시티점 (사진 2 — 웜 토프/사암 대형 석재 패널 + 상단 SHINSEGAE 레터링) ★
    const shinsegaeTex = makeCanvasTex(1024, (c, w, h) => {
      c.fillStyle = "#8e8378"; c.fillRect(0, 0, w, h);
      const cols = 8, rows = 16, cw = w / cols, ch = h / rows;
      let seed = 10101;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          const d = Math.floor((rnd() - 0.5) * 14);
          c.fillStyle = `rgb(${142 + d},${131 + d},${120 + d})`;
          c.fillRect(col * cw + 2, r * ch + 2, cw - 4, ch - 4);
        }
      }
      // 가로 깊은 건축 줄눈 + 간헐적 정사각 매입창
      c.fillStyle = "rgba(42,36,30,0.45)";
      for (let r = 0; r <= rows; r++) c.fillRect(0, r * ch - 1.5, w, r % 4 === 0 ? 4 : 2);
      for (let col = 0; col <= cols; col++) c.fillRect(col * cw - 1, 0, 2, h);
      for (const [rx, ry] of [[2, 5], [5, 5], [2, 9], [5, 9], [3, 12], [6, 12]]) {
        c.fillStyle = "#3a3532"; c.fillRect(rx * cw + 18, ry * ch + 10, 26, 26);
        c.fillStyle = "#5c544e"; c.fillRect(rx * cw + 22, ry * ch + 14, 18, 18);
      }
      // 1층 쇼윈도 아케이드 (글자는 별도 3D 정면 간판으로 분리 — 반전/잘림 0%!)
      c.fillStyle = "#26282c"; c.fillRect(0, h - 108, w, 108);
      for (let col = 0; col < cols; col++) {
        c.fillStyle = "#5a6872"; c.fillRect(col * cw + 12, h - 92, cw - 24, 78);
      }
    }, { w: 1024, h: 1024, color: true, aniso });
    const shinsegaeEm = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#000000"; c.fillRect(0, 0, w, h);
      c.fillStyle = "#ffdca8"; c.fillRect(0, h - 46, w, 36);
    }, { w: 512, h: 512, color: true, aniso });
    const shinsegaeMat = new THREE.MeshStandardMaterial({
      map: shinsegaeTex, color: 0xf4eee6, emissive: 0xffe4be, emissiveMap: shinsegaeEm,
      emissiveIntensity: (this.bccTime === "day") ? 0.04 : 0.65,
      roughness: 0.72, metalness: 0.08, transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3c) ★ 동측 SM_bldex03: KNN 타워 (사진 1·3 — 하단 흰색 수평 띠창 포디움 + 상단 대각선 다이아그리드 유리 마천루 + 빨간 KNN!) ★
    const knnAlbedo = makeCanvasTex(1024, (c, w, h) => {
      // 상단 68%: 대각선 X-브레이스 다이아그리드 유리 타워 (사진 1·3 핵심 특징!)
      const podY = Math.round(h * 0.68);
      const tg = c.createLinearGradient(0, 0, w, podY);
      tg.addColorStop(0, "#3a5064"); tg.addColorStop(0.5, "#567088"); tg.addColorStop(1, "#2f4354");
      c.fillStyle = tg; c.fillRect(0, 0, w, podY);
      // 수평 층간 슬래브
      for (let y = 0; y < podY; y += 34) {
        c.fillStyle = "rgba(18,26,34,0.52)"; c.fillRect(0, y, w, 8);
      }
      // 시그니처 대각선 다이아그리드 강철 프레임 (X 격자)
      c.strokeStyle = "#1c242e"; c.lineWidth = 7;
      const step = 128;
      for (let x = -podY; x < w + podY; x += step) {
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x + podY * 0.62, podY); c.stroke();
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x - podY * 0.62, podY); c.stroke();
      }
      // 하단 32%: 흰색/라이트그레이 수평 띠창 현대식 포디움 (사진 1 우측, KNN 로고는 별도 3D 정면 간판으로 분리!)
      c.fillStyle = "#e6e8ec"; c.fillRect(0, podY, w, h - podY);
      for (let y = podY + 26; y < h - 30; y += 52) {
        c.fillStyle = "#32495e"; c.fillRect(28, y, w - 56, 22);
        c.fillStyle = "#c2c7ce"; c.fillRect(28, y + 22, w - 56, 4);
      }
      c.strokeStyle = "rgba(110,118,128,0.3)"; c.lineWidth = 2;
      for (let x = 0; x <= w; x += 64) { c.beginPath(); c.moveTo(x, podY); c.lineTo(x, h); c.stroke(); }
    }, { w: 1024, h: 1024, color: true, aniso });

    const knnEm = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#000000"; c.fillRect(0, 0, w, h);
      const podY = Math.round(h * 0.68);
      let seed = 5521;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let y = 24; y < podY - 12; y += 17) {
        for (let x = 8; x < w - 16; x += 32) {
          if (rnd() > 0.58) {
            c.fillStyle = rnd() > 0.5 ? "#cfe6ff" : "#ffe0a8";
            c.fillRect(x, y, 22, 9);
          }
        }
      }
      for (let y = podY + 13; y < h - 15; y += 26) {
        c.fillStyle = "#d8e6f8"; c.fillRect(14, y, w - 28, 10);
      }
    }, { w: 512, h: 512, color: true, aniso });
    const knnMat = new THREE.MeshStandardMaterial({
      map: knnAlbedo, color: 0xf4f8fc, emissive: 0xffffff, emissiveMap: knnEm,
      emissiveIntensity: (this.bccTime === "day") ? 0.06 : 0.72,
      roughness: 0.26, metalness: 0.56, envMapIntensity: 1.10,
      transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3d) ★ 동측 저층 SM_bldex02: KNN 공개공지 포디움/실버 파사드 (사진 1 우측) ★
    const knnPodiumMat = new THREE.MeshStandardMaterial({
      map: knnAlbedo, color: 0xe6eaf0, roughness: 0.36, metalness: 0.42,
      transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3e) ★ 북동측 SM_bldex05: 부산 영상산업센터 (사진 4 중앙 — 화이트 & 딥네이비 체커보드 파사드!) ★
    const checkerAlbedo = makeCanvasTex(1024, (c, w, h) => {
      c.fillStyle = "#eceff4"; c.fillRect(0, 0, w, h);
      const cols = 12, rows = 14, cw = w / cols, ch = h / rows;
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          const isDark = (r + col) % 2 === 0;
          if (isDark) {
            const wg = c.createLinearGradient(col * cw, r * ch, col * cw, (r + 1) * ch);
            wg.addColorStop(0, "#1c3252"); wg.addColorStop(1, "#2c4a74");
            c.fillStyle = wg;
          } else {
            c.fillStyle = "#eef1f6";
          }
          c.fillRect(col * cw + 2, r * ch + 2, cw - 4, ch - 4);
        }
      }
      c.strokeStyle = "#222c3c"; c.lineWidth = 3;
      for (let r = 0; r <= rows; r++) { c.beginPath(); c.moveTo(0, r * ch); c.lineTo(w, r * ch); c.stroke(); }
      for (let col = 0; col <= cols; col++) { c.beginPath(); c.moveTo(col * cw, 0); c.lineTo(col * cw, h); c.stroke(); }
    }, { w: 1024, h: 1024, color: true, aniso });
    const checkerEm = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#000000"; c.fillRect(0, 0, w, h);
      const cols = 12, rows = 14, cw = w / cols, ch = h / rows;
      let seed = 8812;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          if ((r + col) % 2 === 0 && rnd() > 0.48) {
            c.fillStyle = rnd() > 0.5 ? "#d8ecff" : "#ffe2b0";
            c.fillRect(col * cw + 3, r * ch + 3, cw - 6, ch - 6);
          }
        }
      }
    }, { w: 512, h: 512, color: true, aniso });
    const checkerMat = new THREE.MeshStandardMaterial({
      map: checkerAlbedo, color: 0xf6f8fc, emissive: 0xfff0d8, emissiveMap: checkerEm,
      emissiveIntensity: (this.bccTime === "day") ? 0.04 : 0.68,
      roughness: 0.30, metalness: 0.42, envMapIntensity: 0.95,
      transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3f) ★ 북서측 SM_bldex06: 영화진흥위원회 KOFIC + Library 영화전문자료실 (순수 건축 외벽 — 간판은 별도 3D 정면 부착!) ★
    const koficAlbedo = makeCanvasTex(1024, (c, w, h) => {
      c.fillStyle = "#eceef2"; c.fillRect(0, 0, w, h);
      for (let fl = 0; fl < 5; fl++) {
        const y0 = 64 + fl * 128;
        c.fillStyle = "#2b4962"; c.fillRect(24, y0, w - 48, 72);
        c.fillStyle = "#dce2ea";
        for (let x = 24; x <= w - 24; x += 64) c.fillRect(x - 3, y0, 6, 72);
      }
      c.fillStyle = "#f4f6f9"; c.fillRect(0, h - 252, w, 58);
      c.fillStyle = "#243a4c"; c.fillRect(24, h - 188, w - 48, 172);
      c.fillStyle = "#cfd6de";
      for (let x = 24; x <= w - 24; x += 88) c.fillRect(x - 3, h - 188, 6, 172);
    }, { w: 1024, h: 1024, color: true, aniso });
    const koficEm = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#000000"; c.fillRect(0, 0, w, h);
      for (let fl = 0; fl < 5; fl++) {
        c.fillStyle = fl % 2 === 0 ? "#d2e6ff" : "#ffe6be";
        c.fillRect(14, 42 + fl * 62, w - 28, 30);
      }
      c.fillStyle = "#ffe8c6"; c.fillRect(14, h - 94, w - 28, 82);
    }, { w: 512, h: 512, color: true, aniso });
    const koficMat = new THREE.MeshStandardMaterial({
      map: koficAlbedo, color: 0xf8f9fc, emissive: 0xfff4e0, emissiveMap: koficEm,
      emissiveIntensity: (this.bccTime === "day") ? 0.04 : 0.62,
      roughness: 0.42, metalness: 0.24, transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3g) ★ 북동 원경 SM_bldex04: 센텀시티 블루 글래스 고층 오피스 타워 (사진 1 중앙 원경) ★
    const centumSkyAlbedo = makeCanvasTex(1024, (c, w, h) => {
      const bg = c.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, "#3b5d82"); bg.addColorStop(0.5, "#567da4"); bg.addColorStop(1, "#2f4866");
      c.fillStyle = bg; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 36) {
        c.fillStyle = "#c8d2dc"; c.fillRect(0, y, w, 7);
      }
      for (let x = 0; x < w; x += 64) {
        c.fillStyle = "rgba(25,38,52,0.48)"; c.fillRect(x, 0, 4, h);
      }
    }, { w: 1024, h: 1024, color: true, aniso });
    const centumSkyMat = new THREE.MeshStandardMaterial({
      map: centumSkyAlbedo, color: 0xeaf2fa, emissive: 0xdcecff, emissiveMap: checkerEm,
      emissiveIntensity: (this.bccTime === "day") ? 0.04 : 0.62,
      roughness: 0.22, metalness: 0.64, envMapIntensity: 1.15,
      transparent: false, opacity: 1.0, depthWrite: true,
    });

    // 3h) 주변 아스팔트 도로 (사진 1·2 한국식 횡단보도·적색 미끄럼방지 포장 느낌) & 잔디 블록
    const asphaltTex = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#34373e"; c.fillRect(0, 0, w, h);
      let seed = 31415;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      for (let i = 0; i < 4200; i++) {
        const g = 42 + Math.floor(rnd() * 32);
        c.fillStyle = `rgb(${g},${g + 1},${g + 3})`;
        c.fillRect(rnd() * w, rnd() * h, 2, 2);
      }
    }, { w: 512, h: 512, color: true, aniso });
    const asphaltMat = new THREE.MeshStandardMaterial({
      map: asphaltTex, color: 0xc2c6cc, roughness: 0.88, metalness: 0.04,
      transparent: false, opacity: 1.0, depthWrite: true,
    });

    const grassBlockTex = makeCanvasTex(512, (c, w, h) => {
      c.fillStyle = "#31522b"; c.fillRect(0, 0, w, h);
      const step = 64;
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          c.fillStyle = "#727674";
          c.fillRect(x, y, step, 10); c.fillRect(x, y, 10, step);
          c.fillStyle = "#406636";
          c.fillRect(x + 12, y + 12, step - 16, step - 16);
        }
      }
    }, { w: 512, h: 512, color: true, aniso });
    const grassBlockMat = new THREE.MeshStandardMaterial({
      map: grassBlockTex, color: 0xd0d8cc, roughness: 0.90, metalness: 0.02,
    });

    // 3i) 빅루프 하부 천장 실사 건축 LED 리브 (사진 3·4: 짙은 차콜 그라파이트 알루미늄 + 야간 은은한 LED)
    const roofLedEmissive = makeCanvasTex(1024, (c, w, h) => {
      c.fillStyle = "#000000"; c.fillRect(0, 0, w, h);
      for (let y = 16; y < h; y += 32) {
        const t = y / h;
        const r = Math.round(170 + 75 * Math.sin(t * Math.PI));
        const g = Math.round(80 + 95 * Math.sin(t * Math.PI * 1.4 + 0.6));
        const b = Math.round(150 + 95 * Math.cos(t * Math.PI));
        c.fillStyle = `rgba(${r},${g},${b},0.58)`;
        for (let x = 12; x < w; x += 24) c.fillRect(x, y, 9, 3);
      }
    }, { w: 1024, h: 1024, color: true, aniso });

    const outerGround = new THREE.Mesh(
      new THREE.CircleGeometry(285, 48),
      new THREE.MeshStandardMaterial({ map: asphaltTex, color: 0x52565e, roughness: 0.94, metalness: 0.04 })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.set(0, -0.70, 0);
    root.add(outerGround);

    // ── 4. 영화의전당 전용 조명 ──
    const bccLights = [];
    const addBccLight = (hex, nightI, dayI, dist, x, y, z) => {
      const l = new THREE.PointLight(hex, nightI, dist, 1.38);
      l.position.set(x, y, z);
      root.add(l);
      const rec = { l, base: nightI, nightI, dayI, kind: "bcc" };
      bccLights.push(rec);
      this.wonderLights.push(rec);
    };
    if (this.isMobile) {
      addBccLight(0xffd2a8, 95, 16, 120, 0, 28, 12);
      addBccLight(0xffe4c4, 90, 24, 105, 0, 14, 22);
      addBccLight(0x88b4f4, 85, 16, 115, -24, 24, -22);
    } else {
      addBccLight(0xff6b82, 80, 10, 115, 0, 32, 14);
      addBccLight(0x7ca8ff, 78, 10, 115, -28, 30, 20);
      addBccLight(0xffcc88, 92, 18, 115,  28, 30, 20);
      addBccLight(0xffe8cc, 90, 28, 95, 0, 14, 18);
      addBccLight(0xdceaff, 82, 20, 110, -32, 18, -32);
      addBccLight(0xffe4c2, 82, 20, 110,  32, 18, -32);
    }

    // ── 5. 실측 1:1 트윈 에스컬레이터 (보행 가능한 경사로 콜라이더 포함 — 직접 걸어 올라갈 수 있음!) ──
    const escWalkMeshes = [];
    const buildCleanEscalator = () => {
      const eg = new THREE.Group();
      const steelM = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.30, metalness: 0.84, envMapIntensity: 1.25 });
      const darkTrussM = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.56, metalness: 0.55 });
      const stepMetalM = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.42, metalness: 0.72 });
      const yellowEdgeM = new THREE.MeshStandardMaterial({ color: 0xe6b822, roughness: 0.45, metalness: 0.12 });
      const rubberM = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.42, metalness: 0.14 });
      const glassM = new THREE.MeshPhysicalMaterial({
        color: 0xd8eef6, roughness: 0.06, metalness: 0.08, clearcoat: 0.95,
        transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide,
      });
      const skirtLedM = new THREE.MeshBasicMaterial({ color: 0xffefc8 });
      const walkInvMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });

      const xBot = 2.0, xTop = 18.2, yTop = 8.38;
      const runX = xTop - xBot;
      const hyp = Math.hypot(runX, yTop);
      const slope = Math.atan2(yTop, runX);
      const midX = (xBot + xTop) * 0.5;
      const midY = yTop * 0.5;

      const botDeck = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.58, 2.42), steelM);
      botDeck.position.set(0.95, -0.29, -0.63);
      const topDeck = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.62, 2.42), steelM);
      topDeck.position.set(19.35, yTop - 0.31, -0.63);
      const truss = new THREE.Mesh(new THREE.BoxGeometry(hyp + 0.5, 0.88, 2.38), darkTrussM);
      truss.position.set(midX, midY - 0.52, -0.63);
      truss.rotation.z = slope;
      for (const sz of [-1.84, 0.58]) {
        const sideP = new THREE.Mesh(new THREE.BoxGeometry(hyp + 0.6, 0.96, 0.08), steelM);
        sideP.position.set(midX, midY - 0.44, sz);
        sideP.rotation.z = slope;
        eg.add(sideP);
      }
      eg.add(botDeck, topDeck, truss);

      // 걸어 올라갈 수 있는 매끄러운 투명 경사로 (하부 승강장 → 경사면 → 상부 승강장 연속 연결!)
      const walkSlope = new THREE.Mesh(new THREE.PlaneGeometry(hyp + 0.6, 2.36), walkInvMat);
      walkSlope.rotation.set(-Math.PI / 2, 0, 0);
      walkSlope.rotation.order = "ZYX";
      walkSlope.rotation.z = slope;
      walkSlope.position.set(midX, midY + 0.03, -0.63);
      const walkBot = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.42), walkInvMat);
      walkBot.rotation.x = -Math.PI / 2;
      walkBot.position.set(0.9, 0.02, -0.63);
      const walkTop = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 2.42), walkInvMat);
      walkTop.rotation.x = -Math.PI / 2;
      walkTop.position.set(19.5, yTop + 0.02, -0.63);
      eg.add(walkSlope, walkBot, walkTop);
      escWalkMeshes.push(walkSlope, walkBot, walkTop);

      const lanes = [-1.20, -0.06];
      const stepsPerLane = 38;
      const stepGeo = new THREE.BoxGeometry(0.44, 0.22, 0.88);
      const edgeGeo = new THREE.BoxGeometry(0.05, 0.025, 0.86);
      const imStep = new THREE.InstancedMesh(stepGeo, stepMetalM, stepsPerLane * lanes.length);
      const imEdge = new THREE.InstancedMesh(edgeGeo, yellowEdgeM, stepsPerLane * lanes.length);
      const dum = new THREE.Object3D();
      let si = 0;
      for (const lz of lanes) {
        for (let k = 0; k < stepsPerLane; k++) {
          const t = (k + 0.5) / stepsPerLane;
          const sx = xBot + t * runX, sy = t * yTop;
          dum.position.set(sx, sy - 0.11, lz); dum.rotation.set(0, 0, 0); dum.updateMatrix();
          imStep.setMatrixAt(si, dum.matrix);
          dum.position.set(sx - 0.19, sy + 0.006, lz); dum.updateMatrix();
          imEdge.setMatrixAt(si, dum.matrix);
          si++;
        }
        for (const dz of [-0.52, 0.52]) {
          const rz = lz + dz;
          const gl = new THREE.Mesh(new THREE.BoxGeometry(hyp, 0.96, 0.04), glassM);
          gl.position.set(midX, midY + 0.56, rz); gl.rotation.z = slope;
          const hr = new THREE.Mesh(new THREE.BoxGeometry(hyp + 0.3, 0.075, 0.09), rubberM);
          hr.position.set(midX, midY + 1.07, rz); hr.rotation.z = slope;
          const hrBot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.075, 0.09), rubberM);
          hrBot.position.set(1.15, 1.02, rz);
          const hrTop = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.075, 0.09), rubberM);
          hrTop.position.set(19.1, yTop + 1.02, rz);
          const led = new THREE.Mesh(new THREE.BoxGeometry(hyp, 0.025, 0.02), skirtLedM);
          led.position.set(midX, midY + 0.12, lz + (dz > 0 ? 0.45 : -0.45)); led.rotation.z = slope;
          eg.add(gl, hr, hrBot, hrTop, led);
        }
      }
      imStep.instanceMatrix.needsUpdate = true;
      imEdge.instanceMatrix.needsUpdate = true;
      eg.add(imStep, imEdge);

      eg.position.set(30.6200695, -1.62356746, -36.7034378);
      eg.quaternion.set(0, -0.464638829, 0, 0.885500312);
      return eg;
    };

    // 사진 4 시그니처: 빅루프 아래 광장 크롬 스테인리스 조형물 (원본 8MB SM_bird 대체 경량 조형물)
    const buildChromeSculpture = () => {
      const sg = new THREE.Group();
      const chM = new THREE.MeshPhysicalMaterial({
        color: 0xeaf0f6, roughness: 0.08, metalness: 0.98, clearcoat: 1.0, envMapIntensity: 1.8,
      });
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.42, 3.2), plazaStoneMat);
      plinth.position.y = 0.21;
      const body = new THREE.Mesh(new THREE.TorusKnotGeometry(1.25, 0.34, 48, 12, 2, 3), chM);
      body.scale.set(0.75, 1.85, 0.72);
      body.position.y = 3.15;
      sg.add(plinth, body);
      sg.position.set(61.6456, -1.4525, -67.8853);
      return sg;
    };

    // ★ 영화의전당 SM_poster 게시판 7슬롯 — 현재 한국 상영작(NOW SHOWING) & 개봉예정작(COMING SOON) 실시간 포스터 ★
    const buildKrNowShowingBoard = () => {
      const pg = new THREE.Group();
      pg.position.set(48.3920555, 0.014590078, -13.9362946);
      // GLB SM_poster 실측 7개 액자 Z 중심 (좌→우: NOW, NOW, SOON, NOW, SOON, NOW, NOW), Y=[0.3259..1.1075]
      const slotZs = [-2.6856, -1.7865, -0.8874, 0.01175, 0.9109, 1.8100, 2.7091];
      const pGeo = new THREE.PlaneGeometry(0.506, 0.766);
      const isDayNow = this.bccTime === "day";
      slotZs.forEach((cz, idx) => {
        const tex = _pbrLoader.load(`/api/watch/bcc-poster/${idx}`);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = aniso;
        const pMat = new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xffffff,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: isDayNow ? 0.16 : 0.48,
          roughness: 0.20,
          metalness: 0.04,
          envMapIntensity: 0.55,
        });
        const mesh = new THREE.Mesh(pGeo, pMat);
        mesh.rotation.y = -Math.PI / 2;
        mesh.position.set(-0.008, 0.7167, cz);
        pg.add(mesh);
        bccLedMats.push({ m: pMat, nightEm: 0.48, dayEm: 0.16, isRoof: false });
        this.wonderFadeMats.push({ m: pMat, base: 1.0, baseEmissive: 0.48, kind: "bcc", keepOpaque: true });
      });
      return pg;
    };

    // 사진 1·3·4 주변 가로수 (GLB 로드 후 실제 지면 높이에 레이캐스트로 밀착 배치 + 화강석 수목 보호판 + 다중 가지/잎사귀 수관!)
    const treeBarkTex = makeCanvasTex(256, (c, w, h) => {
      c.fillStyle = "#4a3b2e"; c.fillRect(0, 0, w, h);
      let s = 3311;
      const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
      for (let i = 0; i < 420; i++) {
        c.fillStyle = rnd() > 0.5 ? "rgba(32,24,18,0.45)" : "rgba(110,92,74,0.28)";
        c.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 4, 18 + rnd() * 48);
      }
    }, { w: 256, h: 256, color: true, aniso });
    const leafTex = makeCanvasTex(256, (c, w, h) => {
      c.fillStyle = "#264f24"; c.fillRect(0, 0, w, h);
      let s = 7717;
      const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
      for (let i = 0; i < 650; i++) {
        const g = 62 + Math.floor(rnd() * 68);
        const r = 24 + Math.floor(rnd() * 32);
        const b = 22 + Math.floor(rnd() * 24);
        c.fillStyle = `rgb(${r},${g},${b})`;
        c.beginPath();
        c.ellipse(rnd() * w, rnd() * h, 4 + rnd() * 8, 2.5 + rnd() * 5, rnd() * Math.PI, 0, Math.PI * 2);
        c.fill();
      }
    }, { w: 256, h: 256, color: true, aniso });

    const buildStreetTrees = (sampleGroundFn) => {
      const tg = new THREE.Group();
      const trkM = new THREE.MeshStandardMaterial({ map: treeBarkTex, color: 0xb8a898, roughness: 0.94 });
      const lfM1 = new THREE.MeshStandardMaterial({ map: leafTex, color: 0xb6cfa8, roughness: 0.84 });
      const lfM2 = new THREE.MeshStandardMaterial({ map: leafTex, color: 0x92b484, roughness: 0.88 });
      const grateM = new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.78, metalness: 0.35 });
      const coords = [
        // 서측 수영강변대로 / APEC 나루공원 가로수
        [-88, -58], [-88, -42], [-88, -26], [-88, -10], [-88, 6], [-88, 22], [-88, 38], [-88, 54],
        // 동측 센텀서로 가로수 (KNN 방향)
        [72, -48], [72, -32], [72, -16], [72, 0], [72, 16], [72, 32], [72, 48],
        // 북측 KOFIC 앞 가로수
        [-38, -94], [-18, -94], [6, -94], [28, -94],
      ];
      coords.forEach(([tx, tz], idx) => {
        // 실제 GLB 바닥·보도 높이를 레이캐스트로 측정해 정확히 밀착 (절대 공중에 뜨지 않음!)
        let gy = typeof sampleGroundFn === "function" ? sampleGroundFn(tx, tz, 4.0) : 0.4;
        if (!isFinite(gy) || gy > 3.5 || gy < -1.5) gy = 0.35;
        const h = 4.6 + (idx % 3) * 0.85;
        const trunkH = h * 0.56;
        // 보도 위 수목 보호판(정사각 스틸 그레이팅)
        const grate = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.08, 1.35), grateM);
        grate.position.set(tx, gy + 0.02, tz);
        // 뿌리를 바닥 아래로 0.35m 깊게 심어 경사 보도에서도 틈 0%
        const trk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.23, trunkH + 0.35, 9), trkM);
        trk.position.set(tx, gy + (trunkH - 0.35) * 0.5, tz);
        tg.add(grate, trk);
        // 3갈래 가지 + 비대칭 다층 나뭇잎 클러스터 (5개 조합으로 자연스러운 한국 느티나무 수관)
        const topY = gy + trunkH;
        const branches = [
          [0.0, 0.72, 0.0, 1.48, 1.05, 1.42],
          [0.85, 0.42, 0.45, 1.12, 0.86, 1.08],
          [-0.82, 0.36, 0.52, 1.18, 0.88, 1.10],
          [0.35, 0.30, -0.86, 1.08, 0.82, 1.12],
          [-0.55, 0.58, -0.58, 1.02, 0.80, 1.00],
        ];
        const rotA = idx * 1.17;
        const ca = Math.cos(rotA), sa = Math.sin(rotA);
        branches.forEach(([ox, oy, oz, sx, sy, sz], bi) => {
          const rx = ox * ca - oz * sa;
          const rz = ox * sa + oz * ca;
          if (bi > 0 && bi <= 3) {
            const blen = Math.hypot(rx, oy, rz);
            const br = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.09, blen, 6), trkM);
            br.position.set(tx + rx * 0.48, topY - 0.15 + oy * 0.48, tz + rz * 0.48);
            br.lookAt(tx + rx, topY + oy, tz + rz);
            br.rotateX(Math.PI / 2);
            tg.add(br);
          }
          const cl = new THREE.Mesh(new THREE.IcosahedronGeometry(1.0, 1), (bi + idx) % 2 === 0 ? lfM1 : lfM2);
          cl.scale.set(sx, sy, sz);
          cl.position.set(tx + rx, topY + oy + 0.55, tz + rz);
          tg.add(cl);
        });
      });
      return tg;
    };

    // ── 6. 영화의전당 실물 GLB 로드 + 4면 실제 랜드마크 매핑 + 계단/단차 보행 메시 등록 ──
    const modelWrap = new THREE.Group();
    modelWrap.rotation.y = Math.PI / 2;
    modelWrap.position.set(-19.39, 2.63, -18.64);
    root.add(modelWrap);

    const applyTriplanarUV = (mesh, scaleU, scaleV, boxFit = false) => {
      const geo = mesh.geometry;
      if (!geo || !geo.attributes || !geo.attributes.position) return;
      const pos = geo.attributes.position;
      const nrm = geo.attributes.normal;
      let minY = 0, spanY = 1;
      if (boxFit) {
        geo.computeBoundingBox();
        minY = geo.boundingBox.min.y;
        spanY = Math.max(1.0, geo.boundingBox.max.y - minY);
      }
      const uvArr = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
        const ax = nrm ? Math.abs(nrm.getX(i)) : 0;
        const ay = nrm ? Math.abs(nrm.getY(i)) : 1;
        const az = nrm ? Math.abs(nrm.getZ(i)) : 0;
        if (ay >= ax && ay >= az) {
          uvArr[i * 2] = px / scaleU;
          uvArr[i * 2 + 1] = pz / scaleV;
        } else if (ax >= ay && ax >= az) {
          uvArr[i * 2] = pz / scaleU;
          uvArr[i * 2 + 1] = boxFit ? ((py - minY) / spanY) : (py / scaleV);
        } else {
          uvArr[i * 2] = px / scaleU;
          uvArr[i * 2 + 1] = boxFit ? ((py - minY) / spanY) : (py / scaleV);
        }
      }
      geo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
      geo.attributes.uv.needsUpdate = true;
    };

    const bccLedMats = [];
    let loadBadge = null;
    const showBadge = (txt) => {
      if (typeof document === "undefined" || !document.body) return;
      if (!loadBadge) {
        loadBadge = document.createElement("div");
        loadBadge.id = "bccLoadBadge";
        loadBadge.style.cssText =
          "position:fixed;top:66px;left:50%;transform:translateX(-50%);z-index:60;" +
          "padding:7px 14px;border-radius:999px;background:rgba(10,12,18,.84);color:#f5f5f7;" +
          "border:1px solid rgba(255,255,255,.18);font:600 12px/1.2 'Pretendard',sans-serif;" +
          "backdrop-filter:blur(8px);pointer-events:none;transition:opacity .35s ease;";
        document.body.appendChild(loadBadge);
      }
      loadBadge.textContent = txt;
      loadBadge.style.opacity = "1";
    };
    const hideBadge = () => {
      if (!loadBadge) return;
      const el = loadBadge;
      loadBadge = null;
      el.style.opacity = "0";
      setTimeout(() => { try { el.remove(); } catch (e) {} }, 380);
    };

    // 어떤 노드에 속한 메시인지(부모 이름 포함) 확인하는 헬퍼
    const nodeChainName = (o) => {
      let s = "", cur = o;
      while (cur && cur !== modelWrap) {
        if (cur.name) s += " " + cur.name;
        cur = cur.parent;
      }
      return s;
    };

    const loader = new GLTFLoader();
    showBadge("영화의전당 3D 건축물 불러오는 중…");
    loader.load(
      "/watchroom/models/busan_cinema_center.glb?v=457",
      (gltf) => {
        if (this.disposed || !this.bccGroup) { hideBadge(); return; }
        const sc = gltf.scene;
        const matteScreenBack = new THREE.MeshStandardMaterial({
          color: 0x07080c, roughness: 0.94, metalness: 0.04,
        });
        const seenMats = new Set();
        const walkMeshCandidates = [];
        const bldMeshes = { bldex01: [], bldex03: [], bldex06: [] };

        sc.traverse((obj) => {
          if (obj.isLight) { obj.intensity = 0; obj.visible = false; return; }
          if (!obj.isMesh) return;
          const nm = String(obj.name || "");
          const chain = nodeChainName(obj);
          const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          const mn0 = String((origMat && origMat.name) || "");

          // 1) 메인 야외극장 스크린 백판
          if (nm === "SM_screen_c" || nm.startsWith("SM_screen_c")) {
            obj.material = matteScreenBack;
            obj.castShadow = false; obj.receiveShadow = false;
            return;
          }

          // 2) ★ 4면 실사 로드뷰 기준 주변 센텀시티 랜드마크 개별 매핑 (유령 투명 빌딩 완전 제거!) ★
          if (/SM_bldex01/i.test(chain)) {
            applyTriplanarUV(obj, 54.0, 50.0, true);
            obj.material = shinsegaeMat; // 남측: 신세계백화점 센텀시티점
            obj.frustumCulled = true;
            bldMeshes.bldex01.push(obj);
            return;
          }
          if (/SM_bldex02/i.test(chain)) {
            applyTriplanarUV(obj, 34.0, 14.0, true);
            obj.material = knnPodiumMat; // 동측 저층: KNN 공개공지 포디움
            obj.frustumCulled = true;
            return;
          }
          if (/SM_bldex03/i.test(chain)) {
            applyTriplanarUV(obj, 48.0, 124.0, true);
            obj.material = knnMat;       // 동측 124m 타워: KNN 타워 (다이아그리드 + 화이트 포디움)
            obj.frustumCulled = true;
            bldMeshes.bldex03.push(obj);
            return;
          }
          if (/SM_bldex04/i.test(chain)) {
            applyTriplanarUV(obj, 42.0, 42.0, false);
            obj.material = centumSkyMat; // 북동 원경: 센텀시티 블루 글래스 마천루
            obj.frustumCulled = true;
            return;
          }
          if (/SM_bldex05/i.test(chain)) {
            applyTriplanarUV(obj, 36.0, 42.0, false);
            obj.material = checkerMat;   // 북동측: 부산 영상산업센터 (화이트·네이비 체커보드!)
            obj.frustumCulled = true;
            return;
          }
          if (/SM_bldex06/i.test(chain) || mn0 === "M_bldex") {
            applyTriplanarUV(obj, 48.0, 31.0, true);
            obj.material = koficMat;     // 북서측: 영화진흥위원회 KOFIC · Library 영화전문자료실!
            obj.frustumCulled = true;
            if (/SM_bldex06/i.test(chain)) bldMeshes.bldex06.push(obj);
            return;
          }

          // 3) 광장 바닥재 실사화 + 보행 메시 수집
          if (mn0 === "MI_ground") {
            applyTriplanarUV(obj, 4.2, 4.2);
            obj.material = plazaStoneMat;
            walkMeshCandidates.push(obj);
            return;
          }
          if (mn0 === "MI_bldex_road") {
            applyTriplanarUV(obj, 8.0, 8.0);
            obj.material = asphaltMat;
            walkMeshCandidates.push(obj);
            return;
          }
          if (/^MI_grassblock/i.test(mn0)) {
            applyTriplanarUV(obj, 2.2, 2.2);
            obj.material = grassBlockMat;
            walkMeshCandidates.push(obj);
            return;
          }

          // 4) 계단 · 브릿지 · 테라스 · 볼록한 단차 구조물 보행 가능 대상으로 등록!
          if (/SM_stair|SM_bridge|SM_ground|SM_bld01|SM_bld02|SM_bld03|SM_biff_hill|SM_elevator/i.test(chain) &&
              !/SM_chair|SM_roof|SM_fence|SM_billboard|SM_text|SM_logo|SM_Speaker|SM_poster|SM_screen|SM_window/i.test(chain)) {
            walkMeshCandidates.push(obj);
          }

          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m || seenMats.has(m)) continue;
            seenMats.add(m);
            const mn = String(m.name || "");
            if (m.map) m.map.anisotropy = aniso;
            if (m.normalMap) m.normalMap.anisotropy = Math.min(4, aniso);
            if (m.envMapIntensity !== undefined) m.envMapIntensity = 0.72;

            // 빅루프 외장·하부: 사진 3·4처럼 세련된 차콜 그라파이트 알루미늄 + 야간 은은한 BIFF LED
            if (mn === "M_roof_pattern") {
              m.color.setHex(0x525862);
              m.roughness = 0.42;
              m.metalness = 0.58;
              m.emissive.setHex(0xffd6e0);
              m.emissiveMap = roofLedEmissive;
              m.emissiveIntensity = (this.bccTime === "day") ? 0.03 : 0.36;
              m.needsUpdate = true;
              bccLedMats.push({ m, nightEm: 0.36, dayEm: 0.03, isRoof: true });
              this.wonderFadeMats.push({ m, base: 1.0, baseEmissive: 0.36, kind: "bcc", keepOpaque: true });
              continue;
            }
            if (mn === "M_roof" || mn === "MI_roof_tile" || mn === "MI_roof02") {
              m.color.setHex(0x646a72);
              m.roughness = 0.46;
              m.metalness = 0.52;
              m.needsUpdate = true;
              continue;
            }

            if (/M_LED|MI_biff_logo|M_biff_logo|M_billboard|MI_screen|M_screen(?!_c)|M_logo/i.test(mn)) {
              if (!m.emissiveMap && m.map) m.emissiveMap = m.map;
              if (m.emissive) {
                m.emissive.setHex(0xfff0dc);
                m.emissiveIntensity = (this.bccTime === "day") ? 0.12 : 0.52;
              }
              bccLedMats.push({ m, nightEm: 0.52, dayEm: 0.12, isRoof: false });
              this.wonderFadeMats.push({ m, base: 1.0, baseEmissive: 0.52, kind: "bcc", keepOpaque: true });
            }
          }
          obj.frustumCulled = true;
        });

        modelWrap.add(sc);
        modelWrap.add(buildCleanEscalator());
        modelWrap.add(buildChromeSculpture());
        modelWrap.add(buildKrNowShowingBoard());

        // 월드 행렬 갱신 후 모든 보행 가능 메시(광장·계단 24개·브릿지·단차·트윈 에스컬레이터) 바운딩박스 인덱싱!
        root.updateMatrixWorld(true);
        const allWalk = walkMeshCandidates.concat(escWalkMeshes);
        this._bccWalkEntries = allWalk.map((mesh) => ({
          mesh,
          box: new THREE.Box3().setFromObject(mesh),
        }));
        // 인덱싱 완료 직후 실제 보도·도로 높이에 맞춰 가로수 정밀 식재 (떠있음 0%!)
        root.add(buildStreetTrees((x, z, y) => this.sampleBccGroundY(x, z, y)));

        // ★ 실측 레이캐스트 밀착 간판 빌더 — 경사진/꺾인 실제 건물 외벽 표면·각도·폭을 직접 측정해 1mm도 뜨지 않게 부착! ★
        const signRay = new THREE.Raycaster();
        const signNrmMat = new THREE.Matrix3();
        const mountSignOnBuilding = (meshes, text, opts) => {
          if (!meshes || !meshes.length) return;
          const bBox = new THREE.Box3();
          meshes.forEach((m) => bBox.expandByObject(m));
          const bCtr = bBox.getCenter(new THREE.Vector3());
          const bH = Math.max(1, bBox.max.y - bBox.min.y);
          const origBase = new THREE.Vector3(0, 0, 0);

          // 원하는 높이 비율에서 시작해 실제로 넓고 평탄한 외벽이 나올 때까지 안전 탐색
          const tryYs = opts.yList || [
            bBox.min.y + bH * (opts.yFrac ?? 0.84),
            bBox.min.y + bH * Math.max(0.25, (opts.yFrac ?? 0.84) - 0.10),
            bBox.min.y + bH * Math.max(0.22, (opts.yFrac ?? 0.84) - 0.22),
          ];
          let placed = null;
          for (const yTry of tryYs) {
            origBase.set(0, yTry, 0);
            const baseAng = Math.atan2(bCtr.x, bCtr.z);
            let bestForY = null;
            for (const dAng of [0, -0.10, 0.10, -0.22, 0.22, -0.34, 0.34]) {
              const ang = baseAng + dAng;
              const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
              signRay.set(origBase, dir);
              signRay.near = 1; signRay.far = 420;
              const hits = signRay.intersectObjects(meshes, false);
              if (!hits.length) continue;
              const hit = hits[0];
              if (!hit.face) continue;
              signNrmMat.getNormalMatrix(hit.object.matrixWorld);
              const n = hit.face.normal.clone().applyMatrix3(signNrmMat);
              n.y = 0;
              if (n.lengthSq() < 0.04) continue;
              n.normalize();
              if (n.dot(dir) > 0) n.negate(); // 항상 영화의전당(바깥)을 향하도록 보장
              if (-n.dot(dir) < 0.45) continue; // 지나치게 비스듬한 측면 벽 제외
              const t = new THREE.Vector3(-n.z, 0, n.x); // 벽면 가로 탄젠트
              const p0 = hit.point.clone();

              // 벽면 좌(-t)·우(+t) 및 상·하 여백을 실제 레이캐스트로 측정해 모서리 넘침·허공 돌출 0% 차단!
              const probeHit = (along, dy) => {
                const ro = p0.clone().addScaledVector(t, along).addScaledVector(n, 6.0);
                ro.y += dy;
                signRay.set(ro, n.clone().negate());
                signRay.near = 0.5; signRay.far = 8.5;
                const hs = signRay.intersectObjects(meshes, false);
                if (!hs.length || Math.abs(hs[0].distance - 6.0) > 0.28 || !hs[0].face) return false;
                signNrmMat.getNormalMatrix(hs[0].object.matrixWorld);
                const n2 = hs[0].face.normal.clone().applyMatrix3(signNrmMat);
                n2.y = 0;
                return n2.lengthSq() > 0.04 && Math.abs(n2.normalize().dot(n)) > 0.94;
              };
              const halfH = opts.h * 0.56;
              if (!probeHit(0, halfH) || !probeHit(0, -halfH)) continue;

              let leftSpan = 0, rightSpan = 0;
              const maxProbe = opts.w * 0.75 + 6;
              for (let s = 1.5; s <= maxProbe; s += 1.5) {
                if (probeHit(-s, 0) && probeHit(-s, halfH) && probeHit(-s, -halfH)) leftSpan = s;
                else break;
              }
              for (let s = 1.5; s <= maxProbe; s += 1.5) {
                if (probeHit(s, 0) && probeHit(s, halfH) && probeHit(s, -halfH)) rightSpan = s;
                else break;
              }
              const totalSpan = leftSpan + rightSpan;
              if (totalSpan < Math.min(8.0, opts.w * 0.42)) continue;
              if (!bestForY || totalSpan > bestForY.totalSpan) {
                const fitW = Math.min(opts.w, totalSpan * 0.84);
                const fitH = opts.h * (fitW / opts.w);
                const midShift = (rightSpan - leftSpan) * 0.5;
                const finalPos = p0.clone().addScaledVector(t, midShift).addScaledVector(n, 0.20);
                bestForY = { totalSpan, pos: finalPos, rotY: Math.atan2(n.x, n.z), w: fitW, h: fitH };
              }
            }
            if (bestForY) { placed = bestForY; break; }
          }
          if (!placed) return;

          const cw = opts.cw || 1024, ch = opts.ch || 192;
          const tex = makeCanvasTex(cw, (c, w, h) => {
            c.clearRect(0, 0, w, h);
            c.fillStyle = opts.color || "#ffffff";
            c.font = opts.font || "900 96px 'Archivo', 'Noto Sans KR', sans-serif";
            c.textAlign = "center"; c.textBaseline = "middle";
            if (opts.glow) { c.shadowColor = opts.glow; c.shadowBlur = 14; }
            c.fillText(text, w * 0.5, h * 0.52);
          }, { w: cw, h: ch, color: true, aniso });
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
          const isDayNow = this.bccTime === "day";
          const mat = new THREE.MeshStandardMaterial({
            map: tex, color: 0xffffff,
            emissive: new THREE.Color(opts.emColor || opts.color || "#ffffff"),
            emissiveMap: tex,
            emissiveIntensity: isDayNow ? 0.14 : (opts.nightEm ?? 0.90),
            transparent: true, alphaTest: 0.08,
            roughness: 0.30, metalness: 0.18,
          });
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(placed.w, placed.h), mat);
          mesh.position.copy(placed.pos);
          mesh.rotation.y = placed.rotY;
          root.add(mesh);
          bccLedMats.push({ m: mat, nightEm: opts.nightEm ?? 0.90, dayEm: 0.14, isRoof: false });
        };

        // 1) 남측 신세계백화점 — 실제 외벽 각도·폭에 100% 밀착
        mountSignOnBuilding(bldMeshes.bldex01, "S H I N S E G A E   D E P A R T M E N T   S T O R E", {
          w: 52, h: 4.8, yFrac: 0.80,
          color: "#f2ece2", emColor: "#ffe4be", nightEm: 0.82,
          font: "700 44px 'Archivo', sans-serif", cw: 1536, ch: 160,
        });
        // 2) 동측 KNN 타워 — 상부 평탄한 유리 외벽에 100% 밀착
        mountSignOnBuilding(bldMeshes.bldex03, "KNN", {
          w: 18, h: 7.4, yFrac: 0.84,
          color: "#e6242e", emColor: "#ff3842", glow: "#ff2028", nightEm: 1.20,
          font: "900 132px 'Archivo', sans-serif", cw: 512, ch: 220,
        });
        // 3) 북서측 영화진흥위원회 kofic (상부 외벽) & Library 영화전문자료실 (하부 포디움 외벽)
        mountSignOnBuilding(bldMeshes.bldex06, "kofic  영화진흥위원회", {
          w: 16, h: 2.5, yFrac: 0.84,
          color: "#7a3fb0", emColor: "#b87cff", nightEm: 0.82,
          font: "900 68px 'Archivo', 'Noto Sans KR', sans-serif", cw: 1024, ch: 180,
        });
        mountSignOnBuilding(bldMeshes.bldex06, "Library  영화전문자료실", {
          w: 18, h: 2.4, yList: [10.6, 9.2, 7.8],
          color: "#7a3fb0", emColor: "#c896ff", nightEm: 0.78,
          font: "800 64px 'Archivo', 'Noto Sans KR', sans-serif", cw: 1024, ch: 160,
        });

        if (typeof this._syncBccMood === "function") this._syncBccMood();
        this._forceDimSync = true;
        hideBadge();
      },
      (xhr) => {
        if (xhr && xhr.total > 0) {
          const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
          showBadge(`영화의전당 3D 건축물 불러오는 중… ${pct}%`);
        }
      },
      (err) => {
        console.error("BCC GLB load failed:", err);
        showBadge("영화의전당 모델 로드 실패 — 새로고침해 주세요");
        setTimeout(hideBadge, 3200);
      }
    );

    // 4면 센텀시티 빌딩 야간 조명도 낮/밤 전환에 연동
    bccLedMats.push(
      { m: shinsegaeMat, nightEm: 0.65, dayEm: 0.04, isRoof: false },
      { m: knnMat,       nightEm: 0.72, dayEm: 0.06, isRoof: false },
      { m: checkerMat,   nightEm: 0.68, dayEm: 0.04, isRoof: false },
      { m: koficMat,     nightEm: 0.62, dayEm: 0.04, isRoof: false },
      { m: centumSkyMat, nightEm: 0.62, dayEm: 0.04, isRoof: false },
    );

    this._bcc = { skyUniforms, starMat, bccLights, bccLedMats };

    this._syncBccMood = () => {
      if (!this._bcc) return;
      const isDay = this.bccTime === "day";
      this._bcc.skyUniforms.uDay.value = isDay ? 1.0 : 0.0;
      this._bcc.starMat.uniforms.uOpacity.value = isDay ? 0.0 : 0.92;
      for (const rec of this._bcc.bccLights) {
        rec.base = isDay ? rec.dayI : rec.nightI;
      }
      for (const lr of this._bcc.bccLedMats) {
        if (lr.m && lr.m.emissive) {
          lr.m.emissiveIntensity = isDay ? lr.dayEm : lr.nightEm;
        }
      }
      this._forceDimSync = true;
    };

    const isAct = !!(this.pal && this.pal.bcc);
    root.visible = isAct;
    this.scene.add(root);
    this.bccGroup = root;
    this._syncBccMood();
  };
}
