(() => {
  'use strict';

  const CONFIG = Object.freeze({
    cesiumVersion: '1.148.1',
    cityBuildingTiles: 'https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/14205-bldg-lod1-latest/tileset.json',
    terrainLayerJson: 'https://tile.plateauview.mlit.go.jp/terrain/layer.json',
    plateauOrthoTemplate: 'https://tile.plateauview.mlit.go.jp/tiles/plateau-ortho-2023/{z}/{x}/{y}.png',
    gsiPhotoTemplate: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
    // Official Keio route-guide Google Maps URL coordinates; treated as an approximate campus anchor,
    // not a surveyed entrance coordinate.
    campusAnchor: Object.freeze({ latitude: 35.3880131, longitude: 139.4272742 }),
    eyeHeightM: 1.65,
    walkSpeedMps: 3.0,
    runSpeedMps: 5.0,
    campusSafetyRadiusM: 1400
  });

  const $ = (id) => document.getElementById(id);
  const ui = {
    status: $('streamStatus'), location: $('locationText'), coords: $('coordinateText'),
    mode: $('modeLabel'), hint: $('hintText'), loading: $('loading'),
    loadingTitle: $('loadingTitle'), loadingMessage: $('loadingMessage'),
    startOverlay: $('startOverlay'), walkHud: $('walkHud'), crosshair: $('crosshair'),
    desktopHint: $('desktopHint'), mobile: $('mobileControls'),
    joystick: $('joystick'), stickKnob: $('stickKnob'), lookZone: $('lookZone'),
    buildingsToggle: $('buildingsToggle'), terrainToggle: $('terrainToggle'),
    orthoToggle: $('orthoToggle'), gsiToggle: $('gsiToggle'),
    buildingsState: $('buildingsState'), terrainState: $('terrainState')
  };

  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const state = {
    mode: 'overview',
    selectedStart: { ...CONFIG.campusAnchor },
    selectedFromMap: false,
    player: { ...CONFIG.campusAnchor, groundHeight: 0, heading: 0, pitch: -0.025 },
    keys: new Set(), touchMove: { x: 0, y: 0 },
    joyPointer: null, lookPointer: null, lastLookX: 0, lastLookY: 0,
    pointerLocked: false,
    terrainProvider: null,
    tileset: null,
    gsiLayer: null,
    orthoLayer: null,
    terrainPromise: null,
    buildingPromise: null,
    terrainCache: new Map(),
    lastTerrainSampleAt: 0,
    lastTerrainSamplePos: null,
    lastFrame: performance.now(),
    animationFrame: null,
    lastUiUpdate: 0,
    mapHandler: null,
    selectedMarker: null,
    collisionChecks: true,
    collisionWarningShown: false,
    initialized: false
  };

  let viewer;
  let screenHandler;

  function setStatus(message, color = 'gold') {
    ui.status.textContent = message;
    ui.status.style.color = color === 'green' ? '#8ce0b6' : color === 'red' ? '#ff9b87' : '#f3d790';
  }

  function showLoading(title, message) {
    ui.loadingTitle.textContent = title;
    ui.loadingMessage.textContent = message;
    $('loadingSpinner').classList.remove('hidden');
    $('retryBtn').classList.add('hidden');
    ui.loading.classList.remove('hidden');
    ui.loading.style.opacity = '1';
  }

  function hideLoading() {
    ui.loading.style.opacity = '0';
    setTimeout(() => ui.loading.classList.add('hidden'), 260);
  }

  function updateCoords() {
    const p = state.player;
    ui.coords.textContent = `${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`;
  }

  function updateModeUi() {
    const walking = state.mode === 'walk';
    document.body.classList.toggle('walking', walking);
    ui.mode.textContent = walking ? '一人称・歩行モード' : '3Dキャンパス俯瞰モード';
    $('walkBtn').classList.toggle('hidden', walking);
    $('exitWalkBtn').classList.toggle('hidden', !walking);
    ui.walkHud.classList.toggle('hidden', !walking);
    ui.crosshair.classList.toggle('hidden', !walking);
    ui.mobile.classList.toggle('hidden', !walking || !isTouch);
    ui.desktopHint.classList.toggle('hidden', !walking || isTouch);
    ui.hint.textContent = walking
      ? (isTouch ? '左スティックで移動、右側をスワイプして見回します。' : 'WASDで移動、Shiftで速歩。画面クリックでマウス視点、Escで解除。')
      : '地図をドラッグして回転・ズーム。地表をクリックすると、そこを歩行開始地点に設定できます。';
    if (viewer) viewer.scene.screenSpaceCameraController.enableInputs = !walking;
  }

  function cartographicFromPlayer() {
    return Cesium.Cartographic.fromDegrees(state.player.longitude, state.player.latitude);
  }

  function setPlayerCamera() {
    const p = state.player;
    const destination = Cesium.Cartesian3.fromDegrees(
      p.longitude, p.latitude, (Number.isFinite(p.groundHeight) ? p.groundHeight : 25) + CONFIG.eyeHeightM
    );
    viewer.camera.setView({
      destination,
      orientation: {
        heading: Cesium.Math.toRadians(p.heading),
        pitch: p.pitch,
        roll: 0
      }
    });
  }

  function focusCampus(animate = true) {
    const { longitude, latitude } = CONFIG.campusAnchor;
    const options = {
      destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, 1200),
      orientation: {
        heading: Cesium.Math.toRadians(5),
        pitch: Cesium.Math.toRadians(-63),
        roll: 0
      },
      duration: animate ? 1.8 : 0
    };
    if (animate) viewer.camera.flyTo(options);
    else viewer.camera.setView(options);
  }

  function addGsiPhotoLayer() {
    if (state.gsiLayer) return state.gsiLayer;
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: CONFIG.gsiPhotoTemplate,
      maximumLevel: 18,
      credit: new Cesium.Credit('地理院タイル（全国最新写真）')
    });
    state.gsiLayer = viewer.imageryLayers.addImageryProvider(provider);
    return state.gsiLayer;
  }

  function addOrthoLayer() {
    if (state.orthoLayer) return state.orthoLayer;
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: CONFIG.plateauOrthoTemplate,
      maximumLevel: 19,
      minimumLevel: 10,
      credit: new Cesium.Credit('PLATEAU-Ortho 2023 / MLIT')
    });
    state.orthoLayer = viewer.imageryLayers.addImageryProvider(provider);
    state.orthoLayer.show = false;
    state.orthoLayer.alpha = 0.96;
    return state.orthoLayer;
  }

  async function loadTerrain() {
    if (state.terrainProvider) return state.terrainProvider;
    if (state.terrainPromise) return state.terrainPromise;
    ui.terrainState.textContent = '読込中';
    state.terrainPromise = (async () => {
      const provider = await Cesium.CesiumTerrainProvider.fromUrl(CONFIG.terrainLayerJson, {
        requestVertexNormals: true
      });
      viewer.terrainProvider = provider;
      viewer.scene.globe.depthTestAgainstTerrain = true;
      state.terrainProvider = provider;
      ui.terrainState.textContent = '読込済';
      return provider;
    })();
    try {
      return await state.terrainPromise;
    } catch (error) {
      state.terrainPromise = null;
      ui.terrainState.textContent = '失敗';
      console.error('PLATEAU terrain load failed:', error);
      throw new Error('PLATEAU地形タイルを読み込めませんでした。通信環境または配信APIを確認してください。');
    }
  }

  async function loadBuildings() {
    if (state.tileset) return state.tileset;
    if (state.buildingPromise) return state.buildingPromise;
    ui.buildingsState.textContent = '読込中';
    state.buildingPromise = (async () => {
      const tileset = await Cesium.Cesium3DTileset.fromUrl(CONFIG.cityBuildingTiles, {
        maximumScreenSpaceError: isTouch ? 12 : 4,
        dynamicScreenSpaceError: true,
        dynamicScreenSpaceErrorDensity: 0.00278,
        dynamicScreenSpaceErrorFactor: 4.0,
        dynamicScreenSpaceErrorHeightFalloff: 0.25,
        skipLevelOfDetail: true,
        baseScreenSpaceError: 1024,
        skipScreenSpaceErrorFactor: 16,
        skipLevels: 1,
        immediatelyLoadDesiredLevelOfDetail: false,
        loadSiblings: false
      });
      tileset.show = ui.buildingsToggle.checked;
      viewer.scene.primitives.add(tileset);
      state.tileset = tileset;
      ui.buildingsState.textContent = '読込済';
      return tileset;
    })();
    try {
      return await state.buildingPromise;
    } catch (error) {
      state.buildingPromise = null;
      ui.buildingsState.textContent = '失敗';
      console.error('PLATEAU buildings load failed:', error);
      throw new Error('藤沢市PLATEAU建物タイルを読み込めませんでした。配信API・通信環境を確認してください。');
    }
  }

  async function ensureRealData() {
    showLoading('実データを読み込んでいます', '地形・建物の配信サービスへ接続しています。');
    setStatus('実データを読込中…');
    const tasks = [];
    if (ui.terrainToggle.checked) tasks.push(loadTerrain());
    if (ui.buildingsToggle.checked) tasks.push(loadBuildings());
    if (!state.gsiLayer && ui.gsiToggle.checked) addGsiPhotoLayer();
    if (ui.orthoToggle.checked) addOrthoLayer().show = true;
    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === 'rejected');
    hideLoading();
    if (failed.length) {
      const message = failed.map((r) => r.reason?.message || '不明な読込エラー').join(' / ');
      setStatus(message, 'red');
      showToast(message);
      return false;
    }
    setStatus('実データレイヤーを読み込みました', 'green');
    return true;
  }

  async function getGroundHeight(latitude, longitude) {
    const key = `${latitude.toFixed(5)}:${longitude.toFixed(5)}`;
    if (state.terrainCache.has(key)) return state.terrainCache.get(key);
    if (!state.terrainProvider) return 25;
    const c = Cesium.Cartographic.fromDegrees(longitude, latitude);
    try {
      const sampled = await Cesium.sampleTerrainMostDetailed(state.terrainProvider, [c]);
      const height = sampled?.[0]?.height;
      const validHeight = Number.isFinite(height) ? height : 25;
      state.terrainCache.set(key, validHeight);
      return validHeight;
    } catch (error) {
      console.warn('Ground height sample unavailable:', error);
      return 25;
    }
  }

  async function refreshGroundHeight(force = false) {
    const now = performance.now();
    const p = state.player;
    const old = state.lastTerrainSamplePos;
    const moved = !old || metersBetween(old.latitude, old.longitude, p.latitude, p.longitude) > 4.5;
    if (!force && (!moved || now - state.lastTerrainSampleAt < 650)) return;
    state.lastTerrainSampleAt = now;
    state.lastTerrainSamplePos = { latitude: p.latitude, longitude: p.longitude };
    p.groundHeight = await getGroundHeight(p.latitude, p.longitude);
    if (state.mode === 'walk') setPlayerCamera();
  }

  function metersBetween(lat1, lon1, lat2, lon2) {
    const meanLat = Cesium.Math.toRadians((lat1 + lat2) / 2);
    const north = (lat2 - lat1) * 111132.92;
    const east = (lon2 - lon1) * 111412.84 * Math.cos(meanLat);
    return Math.hypot(east, north);
  }

  function offsetMeters(latitude, longitude, eastMeters, northMeters) {
    const lat = latitude + northMeters / 111132.92;
    const cosLat = Math.max(0.1, Math.cos(Cesium.Math.toRadians(latitude)));
    const lon = longitude + eastMeters / (111412.84 * cosLat);
    return { latitude: lat, longitude: lon };
  }

  function withinSafetyRadius(next) {
    return metersBetween(CONFIG.campusAnchor.latitude, CONFIG.campusAnchor.longitude, next.latitude, next.longitude) <= CONFIG.campusSafetyRadiusM;
  }

  function detectNearbySurface() {
    if (!state.tileset || !viewer.scene.pickPositionSupported || !state.collisionChecks) return false;
    const canvas = viewer.canvas;
    const x = canvas.clientWidth * 0.5;
    const y = canvas.clientHeight * 0.50;
    const offsets = [-22, 0, 22];
    for (const dx of offsets) {
      const pos = viewer.scene.pickPosition(new Cesium.Cartesian2(x + dx, y));
      if (!Cesium.defined(pos)) continue;
      const distance = Cesium.Cartesian3.distance(viewer.camera.positionWC, pos);
      if (Number.isFinite(distance) && distance < 1.05) return true;
    }
    return false;
  }

  function movePlayer(dt) {
    const keyForward = (state.keys.has('KeyW') || state.keys.has('ArrowUp') ? 1 : 0)
      - (state.keys.has('KeyS') || state.keys.has('ArrowDown') ? 1 : 0);
    const keySide = (state.keys.has('KeyD') || state.keys.has('ArrowRight') ? 1 : 0)
      - (state.keys.has('KeyA') || state.keys.has('ArrowLeft') ? 1 : 0);
    const forward = keyForward - state.touchMove.y;
    const side = keySide + state.touchMove.x;
    const magnitude = Math.hypot(forward, side);
    if (magnitude < 0.035) return;
    const f = forward / Math.max(1, magnitude);
    const s = side / Math.max(1, magnitude);
    const running = state.keys.has('ShiftLeft') || state.keys.has('ShiftRight');
    const speed = running ? CONFIG.runSpeedMps : CONFIG.walkSpeedMps;
    const heading = Cesium.Math.toRadians(state.player.heading);
    const east = (Math.sin(heading) * f + Math.cos(heading) * s) * speed * dt;
    const north = (Math.cos(heading) * f - Math.sin(heading) * s) * speed * dt;
    const candidate = offsetMeters(state.player.latitude, state.player.longitude, east, north);
    if (!withinSafetyRadius(candidate)) {
      if (!state.collisionWarningShown) {
        showToast('試作版の歩行範囲（開始地点から約1.4km）を超えるため停止しました。');
        state.collisionWarningShown = true;
      }
      return;
    }
    // Depth-buffer guard: only works for geometry currently loaded and visible by Cesium.
    if ((forward > 0.02 || Math.abs(side) > 0.02) && detectNearbySurface()) return;
    state.player.latitude = candidate.latitude;
    state.player.longitude = candidate.longitude;
    refreshGroundHeight(false);
  }

  function setSelectedStart(latitude, longitude, pickedHeight = null) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    state.selectedStart = {
      latitude, longitude,
      groundHeight: state.terrainProvider && Number.isFinite(pickedHeight) ? pickedHeight : null
    };
    state.selectedFromMap = true;
    if (state.selectedMarker) viewer.entities.remove(state.selectedMarker);
    state.selectedMarker = viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(longitude, latitude, 8),
      point: { pixelSize: 12, color: Cesium.Color.fromCssColorString('#f5d16f'), outlineColor: Cesium.Color.BLACK, outlineWidth: 2, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND },
      label: { text: '歩行開始地点', font: '12px sans-serif', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -20), distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2500) }
    });
    setStatus('歩行開始地点を設定しました', 'green');
    showToast('この地点から一人称で歩けます。');
  }

  async function enterWalk() {
    const loaded = await ensureRealData();
    state.player.latitude = state.selectedStart.latitude;
    state.player.longitude = state.selectedStart.longitude;
    state.player.heading = 0;
    state.player.pitch = -0.025;
    const sampledHeight = await getGroundHeight(state.player.latitude, state.player.longitude);
    state.player.groundHeight = state.terrainProvider
      ? sampledHeight
      : (Number.isFinite(state.selectedStart.groundHeight) ? state.selectedStart.groundHeight : 25);
    state.lastTerrainSamplePos = { latitude: state.player.latitude, longitude: state.player.longitude };
    state.mode = 'walk';
    updateModeUi();
    startWalkAnimation();
    $('startOverlay').classList.add('hidden');
    ui.location.textContent = '選択地点付近';
    updateCoords();
    setPlayerCamera();
    if (!loaded) showToast('一部の実データを取得できません。読み込み状態を確認してください。', 3500);
    else if (!state.tileset) showToast('建物タイル未読込です。地形・写真上を歩行できます。', 3500);
    else showToast(isTouch ? '左スティックで移動、右側をスワイプして見回します。' : 'WASDで移動。画面をクリックするとマウス視点になります。');
  }

  function exitWalk() {
    state.mode = 'overview';
    stopWalkAnimation();
    state.keys.clear();
    state.touchMove = { x: 0, y: 0 };
    if (document.pointerLockElement) document.exitPointerLock?.();
    updateModeUi();
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(state.player.longitude, state.player.latitude, 520),
      orientation: { heading: Cesium.Math.toRadians(state.player.heading), pitch: Cesium.Math.toRadians(-48), roll: 0 },
      duration: 1.2
    });
    $('startOverlay').classList.add('hidden');
  }

  function showToast(message, duration = 2600) {
    const el = $('hintText');
    const old = el.textContent;
    el.textContent = message;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { el.textContent = old; }, duration);
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function setupFacilities() {
    const items = [
      ['Α（アルファ）館／本館', '総合受付などを置く本館。'],
      ['Ω（オメガ）館', '大講義室棟。'],
      ['Μ（ミュー）館／メディアセンター', '図書館、ITC、槇文彦ルーム。'],
      ['κ（カッパ）館', '研究室・講義室棟。'],
      ['ε（エプシロン）館', '研究室・講義室棟。'],
      ['ι（イオタ）館', '研究室・講義室棟。'],
      ['ο（オミクロン）館', '研究室・講義室棟。'],
      ['λ（ラムダ）館', '研究室・講義室棟。'],
      ['Θ（シータ）館', '大講義室棟。'],
      ['Δ（デルタ）館', '研究棟。'],
      ['τ（タウ）館', '大学院棟。'],
      ['Ψ（サイ）館', 'クラブハウス棟。'],
      ['Φ（フィー）館', 'クラブハウス棟。'],
      ['Γ（ガンマ）館', '体育館。'],
      ['Σ（シグマ）館', '生協購買部、教職員食堂、学生食堂、ファカルティクラブ、鴨池ラウンジ等。'],
      ['学生ラウンジ／鴨池テラス', 'Subway、鴨池テラス。'],
      ['ガリバー池（鴨池）', '大学中央部の池。'],
      ['看護医療学部校舎', '遠藤4411の独立した校舎エリア。'],
      ['SFC-IV', '慶應藤沢イノベーションビレッジ。'],
      ['セミナーゲストハウス', 'キャンパス内のセミナー宿泊施設。'],
      ['ν（ニュー）棟', '研究棟。'],
      ['Ζ（ゼータ）館', '研究棟、DFF-M。'],
      ['βヴィレッジ', 'β1〜4、βドーム、βパビリオン、βスタジオ、DFF-W。'],
      ['湘南藤沢中等部・高等部', '中等部・高等部エリア。'],
      ['湘南藤沢国際学生寮', '国際学生寮。'],
      ['Η（イータ）ヴィレッジ', 'ソルト・ハウス、パプリカ、ターメリック、ローズマリー、バジルの各ハウス。']
    ];
    const root = $('facilityList');
    for (const [name, details] of items) {
      const card = document.createElement('article');
      card.className = 'facility';
      const title = document.createElement('strong');
      const body = document.createElement('span');
      title.textContent = name;
      body.textContent = details;
      card.append(title, body);
      root.appendChild(card);
    }
  }

  function setupInput() {
    window.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) event.preventDefault();
      if (state.mode !== 'walk') return;
      state.keys.add(event.code);
      if (event.code === 'Escape' && document.pointerLockElement) document.exitPointerLock?.();
    }, { passive: false });
    window.addEventListener('keyup', (event) => state.keys.delete(event.code));
    window.addEventListener('blur', () => { state.keys.clear(); state.touchMove = { x: 0, y: 0 }; });

    viewer.canvas.addEventListener('click', () => {
      if (state.mode === 'walk' && !isTouch && !document.pointerLockElement) viewer.canvas.requestPointerLock?.();
    });
    document.addEventListener('pointerlockchange', () => { state.pointerLocked = document.pointerLockElement === viewer.canvas; });
    document.addEventListener('mousemove', (event) => {
      if (state.mode !== 'walk' || !state.pointerLocked) return;
      state.player.heading = (state.player.heading - (event.movementX || 0) * 0.10 + 360) % 360;
      state.player.pitch = Math.max(-1.28, Math.min(0.18, state.player.pitch - (event.movementY || 0) * 0.0018));
    });

    ui.joystick.addEventListener('pointerdown', (event) => {
      state.joyPointer = event.pointerId;
      ui.joystick.setPointerCapture(event.pointerId);
      updateJoystick(event);
    });
    ui.joystick.addEventListener('pointermove', (event) => { if (event.pointerId === state.joyPointer) updateJoystick(event); });
    const endJoy = (event) => {
      if (event.pointerId !== state.joyPointer) return;
      state.joyPointer = null;
      state.touchMove = { x: 0, y: 0 };
      ui.stickKnob.style.left = '50%'; ui.stickKnob.style.top = '50%';
    };
    ui.joystick.addEventListener('pointerup', endJoy);
    ui.joystick.addEventListener('pointercancel', endJoy);

    function updateJoystick(event) {
      const rect = ui.joystick.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const radius = 39;
      const length = Math.hypot(dx, dy) || 1;
      const scale = Math.min(1, radius / length);
      const nx = dx * scale, ny = dy * scale;
      ui.stickKnob.style.left = `${50 + nx / rect.width * 100}%`;
      ui.stickKnob.style.top = `${50 + ny / rect.height * 100}%`;
      state.touchMove = { x: nx / radius, y: ny / radius };
    }

    ui.lookZone.addEventListener('pointerdown', (event) => {
      state.lookPointer = event.pointerId;
      state.lastLookX = event.clientX;
      state.lastLookY = event.clientY;
      ui.lookZone.setPointerCapture(event.pointerId);
    });
    ui.lookZone.addEventListener('pointermove', (event) => {
      if (event.pointerId !== state.lookPointer || state.mode !== 'walk') return;
      const dx = event.clientX - state.lastLookX;
      const dy = event.clientY - state.lastLookY;
      state.lastLookX = event.clientX; state.lastLookY = event.clientY;
      state.player.heading = (state.player.heading - dx * 0.17 + 360) % 360;
      state.player.pitch = Math.max(-1.28, Math.min(0.18, state.player.pitch - dy * 0.003));
    });
    const endLook = (event) => { if (event.pointerId === state.lookPointer) state.lookPointer = null; };
    ui.lookZone.addEventListener('pointerup', endLook);
    ui.lookZone.addEventListener('pointercancel', endLook);

    screenHandler = new Cesium.ScreenSpaceEventHandler(viewer.canvas);
    screenHandler.setInputAction((click) => {
      if (state.mode !== 'overview') return;
      // Select the terrain ellipsoid rather than a clicked roof surface from the 3D building tiles.
      const ray = viewer.camera.getPickRay(click.position);
      let worldPosition = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
      if (!Cesium.defined(worldPosition)) worldPosition = viewer.camera.pickEllipsoid(click.position, Cesium.Ellipsoid.WGS84);
      if (!Cesium.defined(worldPosition)) return;
      const carto = Cesium.Cartographic.fromCartesian(worldPosition);
      const lat = Cesium.Math.toDegrees(carto.latitude);
      const lon = Cesium.Math.toDegrees(carto.longitude);
      if (!withinSafetyRadius({ latitude: lat, longitude: lon })) {
        showToast('歩行開始地点は初期位置から約1.4km以内を選んでください。');
        return;
      }
      setSelectedStart(lat, lon, carto.height);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  function setupButtons() {
    $('startOverviewBtn').addEventListener('click', () => {
      $('startOverlay').classList.add('hidden');
      focusCampus(true);
    });
    $('startWalkBtn').addEventListener('click', enterWalk);
    $('walkBtn').addEventListener('click', enterWalk);
    $('exitWalkBtn').addEventListener('click', exitWalk);
    $('homeBtn').addEventListener('click', () => { if (state.mode === 'walk') exitWalk(); focusCampus(true); });
    $('mapBtn').addEventListener('click', () => openModal('mapModal'));
    $('placesBtn').addEventListener('click', () => openModal('placesModal'));
    $('helpBtn').addEventListener('click', () => openModal('helpModal'));
    document.querySelectorAll('[data-close]').forEach((button) => {
      button.addEventListener('click', () => closeModal(button.dataset.close));
    });
    $('loadDataBtn').addEventListener('click', ensureRealData);

    ui.buildingsToggle.addEventListener('change', async () => {
      if (ui.buildingsToggle.checked) {
        try { (await loadBuildings()).show = true; }
        catch (error) { setStatus(error.message, 'red'); }
      } else if (state.tileset) state.tileset.show = false;
    });
    ui.terrainToggle.addEventListener('change', async () => {
      if (ui.terrainToggle.checked) {
        try { await loadTerrain(); }
        catch (error) { setStatus(error.message, 'red'); }
      } else {
        viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
        setStatus('楕円体地形に切り替えました');
      }
    });
    ui.orthoToggle.addEventListener('change', () => {
      const layer = addOrthoLayer();
      layer.show = ui.orthoToggle.checked;
      setStatus(ui.orthoToggle.checked ? 'PLATEAU航空写真レイヤーを表示' : 'PLATEAU航空写真レイヤーを非表示');
    });
    ui.gsiToggle.addEventListener('change', () => {
      if (ui.gsiToggle.checked) addGsiPhotoLayer().show = true;
      else if (state.gsiLayer) state.gsiLayer.show = false;
    });
  }

  function animate() {
    if (state.mode !== 'walk' || document.hidden) {
      state.animationFrame = null;
      return;
    }
    state.animationFrame = requestAnimationFrame(animate);
    const now = performance.now();
    const dt = Math.min(0.04, Math.max(0, (now - state.lastFrame) / 1000));
    state.lastFrame = now;
    movePlayer(dt);
    setPlayerCamera();
    if (now - state.lastUiUpdate > 180) {
      updateCoords();
      state.lastUiUpdate = now;
    }
  }

  function startWalkAnimation() {
    if (state.animationFrame !== null || document.hidden || state.mode !== 'walk') return;
    state.lastFrame = performance.now();
    state.animationFrame = requestAnimationFrame(animate);
  }

  function stopWalkAnimation() {
    if (state.animationFrame !== null) cancelAnimationFrame(state.animationFrame);
    state.animationFrame = null;
  }

  async function initialise() {
    if (!window.Cesium) {
      setStatus('CesiumJSを読み込めません。ネット接続とCDNを確認してください。', 'red');
      $('startOverlay').classList.remove('hidden');
      $('loadingSpinner').classList.add('hidden');
      ui.loadingTitle.textContent = '3Dエンジンを読み込めません';
      ui.loadingMessage.textContent = 'インターネット接続後に再読み込みしてください。';
      $('retryBtn').classList.remove('hidden');
      ui.loading.style.opacity = '1';
      ui.loading.classList.remove('hidden');
      return;
    }

    viewer = new Cesium.Viewer('cesiumContainer', {
      baseLayer: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      animation: false,
      timeline: false,
      fullscreenButton: false,
      vrButton: false,
      geocoder: false,
      homeButton: false,
      infoBox: false,
      sceneModePicker: false,
      selectionIndicator: false,
      navigationHelpButton: false,
      scene3DOnly: true,
      shouldAnimate: true,
      requestRenderMode: false,
      maximumRenderTimeChange: Infinity
    });
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#7c987b');
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.scene.skyAtmosphere.show = true;
    viewer.scene.fog.enabled = true;
    viewer.scene.fog.density = 0.00016;
    viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, isTouch ? 1.15 : 1.5);
    viewer.scene.screenSpaceCameraController.enableCollisionDetection = true;
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 12;
    viewer.scene.screenSpaceCameraController.maximumZoomDistance = 150000;
    viewer.scene.globe.enableLighting = false;
    viewer.clock.shouldAnimate = true;

    addGsiPhotoLayer();
    addOrthoLayer();
    setupFacilities();
    setupInput();
    setupButtons();
    focusCampus(false);
    updateCoords();
    updateModeUi();
    hideLoading();
    state.initialized = true;

    // Load the checked real-data layers automatically. The user can still retry from the layer panel.
    const initialTasks = [];
    if (ui.terrainToggle.checked) initialTasks.push(loadTerrain());
    if (ui.buildingsToggle.checked) initialTasks.push(loadBuildings());
    Promise.allSettled(initialTasks).then((results) => {
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length) {
        setStatus('一部の実データを読み込めません。通信状態を確認してください。', 'red');
      } else {
        setStatus('建物・地形レイヤー準備済み', 'green');
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopWalkAnimation();
      state.keys.clear();
      state.touchMove = { x: 0, y: 0 };
    } else {
      startWalkAnimation();
    }
  });

  $('retryBtn').addEventListener('click', () => window.location.reload());

  window.addEventListener('resize', () => {
    if (!viewer) return;
    viewer.resize();
    viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, isTouch ? 1.15 : 1.5);
  });

  initialise().catch((error) => {
    console.error(error);
    setStatus(error.message || '初期化エラー', 'red');
    $('loadingSpinner').classList.add('hidden');
    ui.loadingTitle.textContent = '3Dマップを初期化できません';
    ui.loadingMessage.textContent = error.message || '通信環境とブラウザ設定を確認してください。';
    $('retryBtn').classList.remove('hidden');
    ui.loading.style.opacity = '1';
    ui.loading.classList.remove('hidden');
  });
})();
