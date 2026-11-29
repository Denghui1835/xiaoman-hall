import * as THREE from 'three';
import { GLTFLoader } from './examples/jsm/loaders/GLTFLoader.js';
import { BANK } from './bank.js';

const ui = Object.fromEntries([
  'scene', 'scene-error', 'status', 'character', 'prompt', 'hint', 'action',
  'hint-body', 'strategy', 'courses', 'subject', 'question-title', 'stem', 'options', 'feedback', 'next', 'praise',
].map(id => [id, document.getElementById(id)]));

const sample = 30;
const deliveryTime = (65 - 1) / sample;
const pickupTime = .9;
const returnTime = (80 - 1) / sample;
const clock = new THREE.Timer();
clock.connect(document);

const states = {
  loading: ['小满正在准备', '问小满', '卡住了？向小满要一句提示。'],
  reading: ['小满在看书', '问小满', '卡住了？向小满要一句提示。'],
  offering: ['小满抬起头', '小满正在递便签', ''],
  delivered: ['小满递来一张便签', '收起便签', ''],
  returning: ['小满正在收回便签', '小满正在收回便签', ''],
  error: ['小满的场景未加载', '问小满', ''],
};
let state = 'loading';
let praiseMode = false;
let actor, mixer, motion, finger, note, renderer, camera, scene;
let phaseTime = 0;
const noteRest = new THREE.Vector3(-.238, .4166, .402);
const notePosition = new THREE.Vector3();
const tipPosition = new THREE.Vector3();
const paperOffset = new THREE.Vector3(.034, -.034, .007);
const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const held = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.50, -.11, -.12));

/* ───────────────────────── 题库与策略 ───────────────────────── */

const COURSES = [
  { id: 'prim', name: '小学一年级' },
  { id: 'ds', name: '数据结构' },
  { id: 'math', name: '高等数学' },
  { id: 'la', name: '线性代数' },
];

// FastStudy 的策略引擎，缩到一间自习室能演完的尺寸：
// 同一批题，距考天数不同，给你的东西就不同。
const MODES = {
  3: { name: '保命模式', note: '只出高频、中低难度，不开新章节', pick: q => q.h === 3 && q.d <= 2 },
  14: { name: '定点爆破', note: '按考频排序，只刷最值钱的', pick: q => q.h >= 2 },
  30: { name: '系统重建', note: '先铺满考点，再攻高频题', pick: () => true },
};

let days = 3;
let course = 'prim';
let queue = [];
let qi = 0;
let answered = false;

function buildQueue() {
  const mode = MODES[days];
  const usable = BANK.filter(q => q.c === course && q.a.length === 1);
  const picked = usable.filter(mode.pick);
  const list = (picked.length ? picked : usable).slice();
  list.sort((a, b) => b.h - a.h || a.d - b.d);
  queue = list;
  qi = 0;
}

function courseName(id) {
  return (COURSES.find(c => c.id === id) || COURSES[0]).name;
}

function renderCourses() {
  ui.courses.replaceChildren(...COURSES.map(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = c.name;
    b.className = c.id === course ? 'on' : '';
    b.addEventListener('click', () => {
      if (c.id === course) return;
      course = c.id;
      renderCourses();
      buildQueue();
      loadQuestion();
    });
    return b;
  }));
}

const dayButtons = [...document.querySelectorAll('.days button')];
for (const b of dayButtons) {
  b.addEventListener('click', () => {
    const picked = Number(b.dataset.days);
    if (picked === days) return;
    days = picked;
    for (const other of dayButtons) other.classList.toggle('on', Number(other.dataset.days) === days);
    buildQueue();
    loadQuestion();
    if (state === 'delivered' || state === 'offering') updateState('returning');
    else if (state === 'reading') updateState('reading');
  });
}

function loadQuestion() {
  const q = queue[qi];
  if (!q) return;
  const mode = MODES[days];
  answered = false;

  ui.strategy.innerHTML = '';
  ui.strategy.append(`距考 ${days} 天 · ${mode.name} `);
  const em = document.createElement('em');
  em.textContent = mode.note;
  ui.strategy.append(em);

  ui.subject.textContent = `${courseName(course)} · ${q.k}`;
  ui['question-title'].textContent = `第 ${qi + 1} 题`;
  ui.stem.textContent = q.t;

  ui.options.replaceChildren(...q.o.map((text, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opt';
    const mark = document.createElement('b');
    mark.textContent = 'ABCD'[i] || '·';
    const span = document.createElement('span');
    span.textContent = text;
    b.append(mark, span);
    b.addEventListener('click', () => choose(i));
    return b;
  }));

  ui.feedback.hidden = true;
  ui.feedback.replaceChildren();
  ui.next.hidden = true;
  ui.hint.hidden = true;
  ui.praise.hidden = true;
  praiseMode = false;
  paintNote(`第 ${qi + 1} 题`, '提示在右边', '先想清楚再选');
}

function choose(picked) {
  if (answered) return;
  const q = queue[qi];
  answered = true;
  const right = q.a[0];
  const ok = picked === right;

  [...ui.options.children].forEach((btn, i) => {
    btn.disabled = true;
    if (i === right) btn.classList.add('right');
    else if (i === picked) btn.classList.add('wrong');
  });

  ui.feedback.className = 'feedback ' + (ok ? 'hit' : 'miss');
  const verdict = document.createElement('span');
  verdict.className = 'verdict';
  verdict.textContent = ok ? '答对了 · ' + q.k : '没答对 · ' + q.k;
  const dl = document.createElement('dl');
  for (const [label, text] of [['考什么', q.w], ['为什么容易错', q.y]]) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = text;
    dl.append(dt, dd);
  }
  const keep = document.createElement('p');
  keep.className = 'keep';
  keep.textContent = '记住这一句：' + q.p;
  ui.feedback.replaceChildren(verdict, dl, keep);
  ui.feedback.hidden = false;

  ui.prompt.hidden = true;
  ui.hint.hidden = true;
  ui.next.hidden = false;
  ui.action.disabled = true;

  if (ok) {
    praiseCard();
    ui.status.textContent = '小满举起一张赞卡';
  } else {
    ui.status.textContent = '小满把便签往前推了推';
  }
}

function nextQuestion() {
  answered = false;
  praiseMode = false;
  ui.praise.hidden = true;
  qi = (qi + 1) % queue.length;
  loadQuestion();
  if (state === 'delivered' || state === 'offering') updateState('returning');
  else if (state === 'reading') updateState('reading');
}

/* ───────────────────────── 便签 ───────────────────────── */

let noteCanvas, noteCtx, noteTex;

function paintNote(title, line1, line2, big) {
  if (!noteCtx) return;
  const pen = noteCtx;
  pen.clearRect(0, 0, 256, 256);
  pen.fillStyle = '#deebac';
  pen.fillRect(0, 0, 256, 256);
  pen.fillStyle = '#bbc981';
  pen.fillRect(0, 0, 256, 18);
  pen.fillStyle = '#475534';
  if (big) {
    pen.textAlign = 'center';
    pen.font = 'bold 104px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    pen.fillText(title, 128, 132);
    pen.font = 'bold 30px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    pen.fillText(line1, 128, 186);
    pen.font = '20px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    pen.fillText(line2, 128, 218);
    pen.textAlign = 'left';
  } else {
    pen.font = 'bold 32px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    pen.fillText(title, 20, 72);
    pen.font = '21px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    pen.fillText(line1, 20, 128);
    pen.fillText(line2, 20, 162);
  }
  if (noteTex) noteTex.needsUpdate = true;
}

function makeNote() {
  noteCanvas = document.createElement('canvas');
  noteCanvas.width = noteCanvas.height = 256;
  noteCtx = noteCanvas.getContext('2d');
  noteTex = new THREE.CanvasTexture(noteCanvas);
  noteTex.colorSpace = THREE.SRGBColorSpace;
  paintNote('小满', '正在', '准备便签');
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(.079, .079), new THREE.MeshStandardMaterial({
    map: noteTex, side: THREE.DoubleSide, roughness: .89,
  }));
  scene.add(paper);
  return paper;
}

/* ───────────────────────── 场景 ───────────────────────── */

function updateState(next) {
  state = next;
  document.body.dataset.state = next;
  const [status, button, prompt] = states[next];
  ui.status.textContent = praiseMode && next === 'offering' ? '小满在写点什么'
    : praiseMode && next === 'delivered' ? '小满举起一张赞卡'
      : status;
  ui.action.textContent = praiseMode && next === 'delivered' ? '收起赞卡' : button;
  ui.prompt.textContent = prompt;
  ui.prompt.hidden = !prompt || praiseMode;
  ui.hint.hidden = (next !== 'delivered' && next !== 'offering') || praiseMode;
  ui.character.disabled = next !== 'reading';
  ui.action.disabled = next !== 'reading' && next !== 'delivered';
}

function flashPraise() {
  ui.praise.hidden = false;
  clearTimeout(flashPraise.timer);
  flashPraise.timer = setTimeout(() => { ui.praise.hidden = true; }, 2200);
}

// 答对：她举起一张写着「赞」的便签，和递提示是同一个动作，只是递的东西不一样
function praiseCard() {
  flashPraise();
  if (!motion) return;
  praiseMode = true;
  paintNote('赞', '答对了', '继续加油', true);
  phaseTime = 0;
  updateState('offering');
}

function requestHint() {
  if (state !== 'reading' || !queue.length) return;
  const q = queue[qi];
  // 便签指路，不给答案：只说这题落在哪个考点上
  ui['hint-body'].textContent = `这道题在「${q.k}」。\n先别看选项，想清楚再选。`;
  paintNote(`第 ${qi + 1} 题`, '考的是这个', '想清楚再选');
  // 便签先给到手，动画跟上；小满没加载出来也能用
  ui.hint.hidden = false;
  ui.prompt.hidden = true;
  if (!motion) {
    ui.action.disabled = true;
    return;
  }
  phaseTime = 0;
  updateState('offering');
}

ui.character.addEventListener('click', requestHint);
ui.action.addEventListener('click', () => {
  if (state === 'reading') requestHint();
  else if (state === 'delivered') {
    praiseMode = false;
    updateState('returning');
  }
});
ui.next.addEventListener('click', nextQuestion);
window.addEventListener('studytrail:request-hint', requestHint);

document.addEventListener('keydown', event => {
  const n = Number(event.key);
  if (n >= 1 && n <= 4 && !answered && queue.length) {
    const btn = ui.options.children[n - 1];
    if (btn && !btn.disabled) btn.click();
  }
});

function box(size, position, color, parent = scene) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ color, roughness: .82 }));
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function addStudyDesk() {
  box([4, .05, 4], [0, -.028, 0], 0x576757);
  box([3.7, 2.1, .08], [0, .95, -.53], 0x67796b);
  const trim = 0x728875;
  for (const x of [-.74, -.37, .37, .74]) box([.011, 1.6, .012], [x, .8, -.478], trim);

  // Compact chair and a desk with an open underside for the seated pose.
  box([.31, .042, .25], [0, .302, -.048], 0x725b44);
  box([.28, .22, .037], [0, .444, -.169], 0x765f48);
  for (const x of [-.12, .12]) {
    for (const z of [-.14, .032]) box([.026, .3, .026], [x, .145, z], 0x594939);
  }
  box([.73, .031, .33], [0, .395, .325], 0xae8058);
  for (const x of [-.325, .325]) {
    for (const z of [.19, .455]) box([.031, .383, .031], [x, .19, z], 0x695442);
  }
  box([.29, .002, .155], [.037, .411, .279], 0x688575);

  const book = new THREE.Group();
  book.position.set(.067, .413, .269);
  book.rotation.y = -.11;
  scene.add(book);
  box([.166, .009, .107], [0, .003, 0], 0x394c3c, book);
  for (const side of [-1, 1]) {
    const page = box([.077, .006, .100], [side * .041, .010, 0], 0xf5e6c6, book);
    page.rotation.z = side * .04;
    for (let line = 0; line < 5; line++) {
      box([.048 - line % 3 * .009, .0006, .0018], [side * .041, .0145, -.028 + line * .012], 0xb3a17e, book);
    }
  }
  const pencil = box([.007, .007, .091], [.195, .417, .28], 0xb8653f);
  pencil.rotation.y = -.33;

  // Lamp, books, and window are scene props. The character mesh comes from the existing Blender file.
  box([.081, .013, .074], [-.239, .419, .226], 0x435b48);
  const stem = box([.015, .17, .015], [-.239, .505, .226], 0x435b48);
  stem.rotation.z = -.13;
  const shade = new THREE.Mesh(new THREE.ConeGeometry(.057, .047, 28, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xb9c392, roughness: .7, side: THREE.DoubleSide }));
  shade.position.set(-.210, .592, .232);
  scene.add(shade);
  for (const [height, depth, tone] of [[.418, .083, 0x697955], [.435, .073, 0x9f6957], [.451, .080, 0xc1ad72]]) {
    box([.092, .016, depth], [.265, height, .245], tone);
  }
  const windowFrame = box([.46, .39, .018], [.46, .78, -.477], 0xa9b59d);
  const windowPane = box([.426, .356, .006], [.46, .78, -.465], 0xbccfbc);
  windowPane.material.emissive.setHex(0x60796b);
  windowPane.material.emissiveIntensity = .6;
  box([.015, .361, .014], [.46, .78, -.458], 0x9caa94);
  box([.435, .015, .014], [.46, .782, -.458], 0x9caa94);
  windowFrame.material.roughness = .95;
}

function light(color, intensity, x, y, z) {
  const lamp = new THREE.DirectionalLight(color, intensity);
  lamp.position.set(x, y, z);
  scene.add(lamp);
}

function resize() {
  const { clientWidth: width, clientHeight: height } = ui.scene;
  if (!width || !height) return;
  const aspect = width / height;
  const half = Math.max(.405, .405 / aspect);
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.top = half;
  camera.bottom = -half;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function applyPose() {
  motion.time = phaseTime;
  mixer.update(0);
  finger.getWorldPosition(tipPosition);
  notePosition.copy(tipPosition).add(paperOffset);
  const pickup = THREE.MathUtils.smoothstep(phaseTime, pickupTime, pickupTime + .43);
  const putDown = 1 - THREE.MathUtils.smoothstep(phaseTime, returnTime, motion.getClip().duration);
  const hold = pickup * putDown;
  note.position.copy(noteRest).lerp(notePosition, hold);
  note.quaternion.copy(flat).slerp(held, hold);
}

// 鼠标挪动时镜头轻微视差，让这间屋子"活着"
const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
window.addEventListener('pointermove', event => {
  gaze.tx = event.clientX / window.innerWidth - .5;
  gaze.ty = event.clientY / window.innerHeight - .5;
});

/* ───────────────────────── 答对了：小满比个赞 ───────────────────────── */

// 每根骨头在局部空间再转一点，叠在暂停的递便签姿态上。
// 手是右臂：抬大臂 → 折小臂 → 拇指伸直、四指收起来。
const PRAISE_POSE = {
  RightArm: [-0.95, 0.10, -0.55],
  RightForeArm: [-0.15, -1.25, 0],
  RightHand: [0, 0, 0.15],
  RightHandThumb1: [0, 0, 0.55],
  RightHandThumb2: [0, 0, 0.25],
  RightHandIndex1: [0, 0, -1.15],
  RightHandIndex2: [0, 0, -1.25],
  RightHandMiddle1: [0, 0, -1.25],
  RightHandMiddle2: [0, 0, -1.35],
  RightHandRing1: [0, 0, -1.25],
  RightHandRing2: [0, 0, -1.35],
  RightHandPinky1: [0, 0, -1.25],
  RightHandPinky2: [0, 0, -1.35],
};

const praiseJoints = [];
let praiseW = 0;
let praiseStart = -1;
let praiseLock = false;
const PRAISE_HOLD = 2200;

function buildPraise(bones, pose) {
  praiseJoints.length = 0;
  for (const [name, euler] of Object.entries(pose)) {
    const bone = bones.get(name);
    if (!bone) continue;
    praiseJoints.push({
      bone,
      base: bone.quaternion.clone(),
      offset: new THREE.Quaternion().setFromEuler(new THREE.Euler(euler[0], euler[1], euler[2])),
    });
  }
}

function praiseNow() {
  flashPraise();
}

const scratch = new THREE.Quaternion();

function applyPraise(delta) {
  if (!praiseJoints.length) return;
  let target = 0;
  if (praiseLock) {
    target = 1;
  } else if (praiseStart >= 0) {
    const t = (performance.now() - praiseStart) / 1000;
    if (t > PRAISE_HOLD / 1000 + .45) {
      praiseStart = -1;
    } else if (t < .35) {
      target = t / .35;
    } else if (t > PRAISE_HOLD / 1000) {
      target = Math.max(0, 1 - (t - PRAISE_HOLD / 1000) / .45);
    } else {
      target = 1;
    }
  }
  praiseW += (target - praiseW) * Math.min(1, delta * 12);
  if (praiseW < .002) return;
  for (const joint of praiseJoints) {
    scratch.copy(joint.base).multiply(joint.offset);
    joint.bone.quaternion.copy(joint.base).slerp(scratch, praiseW);
  }
}

function draw(timestamp) {
  clock.update(timestamp);
  const delta = Math.min(clock.getDelta(), .05);
  if (state === 'offering') {
    phaseTime = Math.min(deliveryTime, phaseTime + delta);
    applyPose();
    if (phaseTime >= deliveryTime) updateState('delivered');
  } else if (state === 'returning') {
    phaseTime = Math.min(motion.getClip().duration, phaseTime + delta);
    applyPose();
    if (phaseTime >= motion.getClip().duration) {
      phaseTime = 0;
      applyPose();
      if (!praiseMode) paintNote(`第 ${qi + 1} 题`, '提示在右边', '先想清楚再选');
      updateState('reading');
    }
  }
  applyPraise(delta);
  gaze.x += (gaze.tx - gaze.x) * .06;
  gaze.y += (gaze.ty - gaze.y) * .06;
  camera.position.set(-.42 + gaze.x * .09, .85 - gaze.y * .06, 1.58);
  camera.lookAt(0, .43, .10);
  renderer.render(scene, camera);
}

async function start() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  ui.scene.append(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x67796b);
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 10);
  camera.position.set(-.42, .85, 1.58);
  camera.lookAt(0, .43, .10);
  scene.add(new THREE.HemisphereLight(0xfff2db, 0x9aa994, 2.4));
  light(0xffe4bb, 2.9, -1.2, 1.4, 1);
  light(0xe1f1e9, 1.15, 1, .85, -.4);
  addStudyDesk();
  note = makeNote();
  new ResizeObserver(resize).observe(ui.scene);
  resize();
  renderer.render(scene, camera);

  // 题目先上，小满后到：模型加载再慢也不挡做题
  renderCourses();
  buildQueue();
  loadQuestion();
  updateState('reading');
  renderer.setAnimationLoop(draw);

  const loader = new GLTFLoader();
  const embedded = document.getElementById('xiaoman-model');
  let gltf;
  try {
    gltf = embedded
      ? await loader.parseAsync(Uint8Array.from(atob(embedded.textContent.trim()), char => char.charCodeAt(0)).buffer, '')
      : await loader.loadAsync('./xiaoman.glb');
  } catch (error) {
    console.error(error);
    ui.status.textContent = '小满还没来，先做题';
    return;
  }
  actor = gltf.scene;
  scene.add(actor);
  const clip = gltf.animations[0];
  const bones = new Map();
  actor.traverse(node => {
    if (node.isSkinnedMesh) node.frustumCulled = false;
    if (!node.isBone) return;
    bones.set(node.name.replace('mixamorig:', ''), node);
    if (node.name.endsWith('RightHandIndex2')) finger = node;
  });
  if (!clip || !finger || clip.duration <= deliveryTime) throw new Error('缺少小满的递便签动作。');
  mixer = new THREE.AnimationMixer(actor);
  motion = mixer.clipAction(clip);
  motion.play();
  motion.paused = true;
  applyPose();

  // 调姿势用：?pose=RightArm:-1,0,-0.6|RightForeArm:0,-1.2,0
  const override = {};
  const raw = new URLSearchParams(location.search).get('pose');
  if (raw) {
    for (const part of raw.split('|')) {
      const [name, nums] = part.split(':');
      if (!name || !nums) continue;
      override[name] = nums.split(',').map(Number);
    }
  }
  const hasOverride = Object.keys(override).length > 0;
  buildPraise(bones, hasOverride ? override : PRAISE_POSE);
  if (hasOverride) {
    praiseLock = true;
    document.title = `praise ${praiseJoints.length} / bones ${bones.size}`;
  }

  window.__xiaomanReady = true;
  if (state === 'reading') updateState('reading');
}

start().catch(error => {
  console.error(error);
  ui['scene-error'].textContent = '小满没能加载。请用支持 WebGL 的浏览器打开。';
  ui['scene-error'].hidden = false;
  // 小满没来，题也要能做
  if (!queue.length) {
    renderCourses();
    buildQueue();
    loadQuestion();
  }
  ui.status.textContent = '小满还没来，先做题';
});

