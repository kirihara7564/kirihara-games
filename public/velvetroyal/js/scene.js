/*
 * VELVET ROYAL - 3D casino scene (Three.js r152, bundled locally).
 * Stylized-but-rich casino: hotel / Las Vegas venues, ellipse table,
 * seated avatars with idle + reaction motion, animated cards and chips.
 */
(function (root) {
  'use strict';
  var THREE = root.THREE;

  var TABLE_RX = 3.35, TABLE_RZ = 1.95, TABLE_Y = 1.02;
  var SLOT_ANGLES = [90, 32, -32, -90, -148, 148]; // degrees, slot 0 = hero (near camera)

  var AVATAR_PRESETS = [
    { name: 'ルナ', skin: 0xf2c9a4, hair: 0x5b3a8c, hairStyle: 'long', suit: 0x27356e, shirt: 0xf5efe2, accessory: 'necklace' },
    { name: 'レオ', skin: 0xc98a5a, hair: 0x1c1712, hairStyle: 'short', suit: 0x2b2b30, shirt: 0xffffff, accessory: 'sunglasses' },
    { name: 'ミサキ', skin: 0xf6d3ae, hair: 0x4a2c17, hairStyle: 'bun', suit: 0x6e1423, shirt: 0xf3e2c7, accessory: 'earrings' },
    { name: 'ジャック', skin: 0xd9a06b, hair: 0x2a1d12, hairStyle: 'hat', suit: 0x17171c, shirt: 0xffffff, accessory: 'bowtie' },
    { name: 'ユキ', skin: 0xf8dcbd, hair: 0x14100e, hairStyle: 'long', suit: 0xe8e0cf, shirt: 0x8c1d2f, accessory: 'necklace' },
    { name: 'タロウ', skin: 0xe0aa74, hair: 0x5a3a1e, hairStyle: 'spiky', suit: 0x2e5d43, shirt: 0xf2e9d8, accessory: 'none' },
    { name: 'ヴィクトリア', skin: 0xf4cfa8, hair: 0xd9a94e, hairStyle: 'waves', suit: 0x0f5132, shirt: 0xf7ead1, accessory: 'earrings' },
    { name: 'ケンジ', skin: 0xdca878, hair: 0x8a8a8a, hairStyle: 'bald', suit: 0x1d2a4a, shirt: 0xdfe8f5, accessory: 'glasses' }
  ];

  var renderer, scene, camera, clock;
  var venue = 'hotel';
  var venueMats = {};      // materials recoloured per venue
  var hotelGroup, vegasGroup;
  var seats = [];          // per slot visual state
  var boardGroup, heroCardGroup, potGroup, deckMesh, buttonMesh, activeRing;
  var boardCards = [], heroCards = [];
  var tweens = [];
  var animSpeed = 1;
  var confetti = null, dust = null;
  var heroHands = null;
  var elapsed = 0;

  // ---------- helpers ----------
  function mat(color, opts) {
    opts = opts || {};
    return new THREE.MeshStandardMaterial(Object.assign(
      { color: color, roughness: 0.65, metalness: 0.05 }, opts));
  }
  function canvasTex(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 4;
    return t;
  }
  function easeInOut(k) { return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; }
  function easeOut(k) { return 1 - Math.pow(1 - k, 3); }
  function tween(dur, fn, ease) {
    return new Promise(function (resolve) {
      tweens.push({ t: 0, dur: dur / animSpeed, fn: fn, ease: ease || easeInOut, resolve: resolve });
    });
  }
  function delay(ms) { return tween(ms / 1000, function () {}); }
  function limb(from, to, radius, material) {
    var dir = new THREE.Vector3().subVectors(to, from);
    var len = dir.length();
    var mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.82, radius, len, 10), material);
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    return mesh;
  }
  function ellipseTube(rx, rz, tube, material, y) {
    var pts = [];
    for (var i = 0; i < 72; i++) {
      var a = i / 72 * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * rx, 0, Math.sin(a) * rz));
    }
    var curve = new THREE.CatmullRomCurve3(pts, true);
    var mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, tube, 12, true), material);
    mesh.position.y = y;
    mesh.castShadow = true;
    return mesh;
  }
  function seatPos(slot, dist) {
    var a = SLOT_ANGLES[slot] * Math.PI / 180;
    var d = dist || 1;
    return new THREE.Vector3(Math.cos(a) * (TABLE_RX + 0.62) * d, 0, Math.sin(a) * (TABLE_RZ + 0.62) * d);
  }
  function feltPos(slot, inset) {
    var a = SLOT_ANGLES[slot] * Math.PI / 180;
    var r = inset || 0.78;
    return new THREE.Vector3(Math.cos(a) * TABLE_RX * r, TABLE_Y + 0.03, Math.sin(a) * TABLE_RZ * r);
  }

  // ---------- textures ----------
  function feltTexture(base, trim) {
    return canvasTex(1024, 640, function (g, w, h) {
      var grad = g.createRadialGradient(w/2, h/2, 60, w/2, h/2, w/2);
      grad.addColorStop(0, base); grad.addColorStop(1, shade(base, -38));
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      // velvet noise
      for (var i = 0; i < 9000; i++) {
        g.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.045) + ')';
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      g.strokeStyle = trim; g.lineWidth = 5;
      g.beginPath(); g.ellipse(w/2, h/2, w * 0.44, h * 0.42, 0, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 2;
      g.beginPath(); g.ellipse(w/2, h/2, w * 0.415, h * 0.39, 0, 0, Math.PI * 2); g.stroke();
      g.fillStyle = trim; g.textAlign = 'center';
      g.font = '600 44px Georgia, serif';
      g.fillText('VELVET  ROYAL', w/2, h * 0.30);
      g.font = '24px Georgia, serif';
      g.fillText('♠  TEXAS HOLD’EM  ♠', w/2, h * 0.72);
    });
  }
  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.max(0, Math.min(255, (n >> 16) + amt));
    var gg = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
    var b = Math.max(0, Math.min(255, (n & 255) + amt));
    return 'rgb(' + r + ',' + gg + ',' + b + ')';
  }
  function woodTexture(base, dark) {
    return canvasTex(512, 512, function (g, w, h) {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      for (var i = 0; i < 90; i++) {
        g.strokeStyle = 'rgba(' + dark + ',' + (0.08 + Math.random() * 0.22) + ')';
        g.lineWidth = 1 + Math.random() * 3;
        g.beginPath();
        var y = Math.random() * h;
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + (Math.random() - 0.5) * 22, w * 0.7, y + (Math.random() - 0.5) * 22, w, y);
        g.stroke();
      }
    });
  }
  function floorTexture() {
    var t = canvasTex(512, 512, function (g, w, h) {
      g.fillStyle = '#2a1a10'; g.fillRect(0, 0, w, h);
      var pw = w / 4;
      for (var x = 0; x < 4; x++) for (var y = 0; y < 2; y++) {
        g.fillStyle = ['#3a2415', '#33200f', '#402a18', '#2e1c0e'][(x + y) % 4];
        g.fillRect(x * pw + 2, y * h / 2 + 2, pw - 4, h / 2 - 4);
        for (var i = 0; i < 14; i++) {
          g.strokeStyle = 'rgba(0,0,0,' + (0.1 + Math.random() * 0.2) + ')';
          g.beginPath();
          var gx = x * pw + Math.random() * pw;
          g.moveTo(gx, y * h / 2); g.lineTo(gx + (Math.random() - 0.5) * 8, (y + 1) * h / 2);
          g.stroke();
        }
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6);
    return t;
  }
  function rugTexture() {
    return canvasTex(1024, 640, function (g, w, h) {
      g.fillStyle = '#3d0f1c'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#c9a24d'; g.lineWidth = 8;
      g.beginPath(); g.ellipse(w/2, h/2, w*0.47, h*0.45, 0, 0, Math.PI*2); g.stroke();
      g.lineWidth = 3;
      g.beginPath(); g.ellipse(w/2, h/2, w*0.43, h*0.41, 0, 0, Math.PI*2); g.stroke();
      g.fillStyle = 'rgba(201,162,77,0.5)';
      for (var i = 0; i < 48; i++) {
        var a = i / 48 * Math.PI * 2;
        g.save();
        g.translate(w/2 + Math.cos(a) * w * 0.45, h/2 + Math.sin(a) * h * 0.43);
        g.rotate(a); g.fillRect(-3, -9, 6, 18); g.restore();
      }
      for (var j = 0; j < 6000; j++) {
        g.fillStyle = 'rgba(255,220,180,' + Math.random() * 0.05 + ')';
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
    });
  }
  function wallTexture() {
    var t = canvasTex(512, 512, function (g, w, h) {
      g.fillStyle = '#3a2833'; g.fillRect(0, 0, w, h);
      // damask-ish diamond pattern
      g.strokeStyle = 'rgba(201,162,77,0.16)'; g.lineWidth = 2;
      for (var x = -1; x < 5; x++) for (var y = -1; y < 5; y++) {
        g.beginPath();
        g.moveTo(x * 128 + 64, y * 128); g.lineTo(x * 128 + 128, y * 128 + 64);
        g.lineTo(x * 128 + 64, y * 128 + 128); g.lineTo(x * 128, y * 128 + 64);
        g.closePath(); g.stroke();
      }
      // panel frame
      g.strokeStyle = 'rgba(201,162,77,0.55)'; g.lineWidth = 6;
      g.strokeRect(26, 26, w - 52, h - 52);
      g.lineWidth = 2; g.strokeRect(44, 44, w - 88, h - 88);
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 2);
    return t;
  }
  function paintingTexture(hueA, hueB) {
    return canvasTex(256, 340, function (g, w, h) {
      var grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, hueA); grad.addColorStop(1, hueB);
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,230,170,0.85)';
      g.beginPath(); g.arc(w * 0.68, h * 0.3, 34, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(10,10,24,0.75)';
      g.beginPath();
      g.moveTo(0, h); g.lineTo(0, h * 0.72); g.lineTo(w * 0.35, h * 0.5);
      g.lineTo(w * 0.62, h * 0.74); g.lineTo(w * 0.85, h * 0.58); g.lineTo(w, h * 0.7);
      g.lineTo(w, h); g.closePath(); g.fill();
      for (var i = 0; i < 40; i++) {
        g.fillStyle = 'rgba(255,255,255,' + (0.3 + Math.random() * 0.7) + ')';
        g.fillRect(Math.random() * w, Math.random() * h * 0.45, 2, 2);
      }
    });
  }

  var SUIT_GLYPH = ['♠', '♥', '♦', '♣'];
  var cardFaceCache = {}, cardBackTex = null;
  function cardFaceTexture(card) {
    var key = card.r + '-' + card.s;
    if (cardFaceCache[key]) return cardFaceCache[key];
    var red = card.s === 1 || card.s === 2;
    var label = ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[card.r] || String(card.r);
    var tex = canvasTex(256, 360, function (g, w, h) {
      g.fillStyle = '#fdfbf6';
      roundRect(g, 2, 2, w - 4, h - 4, 22); g.fill();
      g.strokeStyle = '#cbbf9e'; g.lineWidth = 3;
      roundRect(g, 5, 5, w - 10, h - 10, 19); g.stroke();
      g.fillStyle = red ? '#b3122e' : '#181a22';
      g.textAlign = 'center';
      g.font = 'bold 68px Georgia, serif';
      g.fillText(label, 44, 74);
      g.font = '56px serif';
      g.fillText(SUIT_GLYPH[card.s], 44, 132);
      g.save(); g.translate(w - 40, h - 62); g.rotate(Math.PI);
      g.font = 'bold 54px Georgia, serif'; g.fillText(label, 0, 0);
      g.font = '44px serif'; g.fillText(SUIT_GLYPH[card.s], 0, 50);
      g.restore();
      if (card.r >= 11 && card.r <= 13) {
        // court card: framed emblem
        g.strokeStyle = red ? '#b3122e' : '#181a22'; g.lineWidth = 4;
        roundRect(g, 62, 58, w - 124, h - 116, 14); g.stroke();
        g.fillStyle = red ? 'rgba(179,18,46,0.12)' : 'rgba(24,26,34,0.10)';
        roundRect(g, 62, 58, w - 124, h - 116, 14); g.fill();
        g.fillStyle = '#c9a24d'; g.font = '64px serif';
        g.fillText(card.r === 13 ? '♚' : card.r === 12 ? '♛' : '♞', w / 2, h / 2 - 26);
        g.fillStyle = red ? '#b3122e' : '#181a22';
        g.font = 'bold 92px Georgia, serif';
        g.fillText(label, w / 2, h / 2 + 72);
        g.font = '52px serif'; g.fillText(SUIT_GLYPH[card.s], w / 2, h / 2 + 128);
      } else if (card.r === 14) {
        g.font = '150px serif'; g.fillText(SUIT_GLYPH[card.s], w / 2, h / 2 + 58);
      } else {
        drawPips(g, card.r, SUIT_GLYPH[card.s], w, h);
      }
    });
    cardFaceCache[key] = tex;
    return tex;
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function drawPips(g, rank, glyph, w, h) {
    var cols = { L: w * 0.32, C: w * 0.5, R: w * 0.68 };
    var rows = { a: h * 0.20, b: h * 0.36, c: h * 0.50, d: h * 0.64, e: h * 0.80 };
    var layouts = {
      2: [['C','a'],['C','e']], 3: [['C','a'],['C','c'],['C','e']],
      4: [['L','a'],['R','a'],['L','e'],['R','e']],
      5: [['L','a'],['R','a'],['C','c'],['L','e'],['R','e']],
      6: [['L','a'],['R','a'],['L','c'],['R','c'],['L','e'],['R','e']],
      7: [['L','a'],['R','a'],['C','b'],['L','c'],['R','c'],['L','e'],['R','e']],
      8: [['L','a'],['R','a'],['C','b'],['L','c'],['R','c'],['C','d'],['L','e'],['R','e']],
      9: [['L','a'],['R','a'],['L','b'],['R','b'],['C','c'],['L','d'],['R','d'],['L','e'],['R','e']],
      10: [['L','a'],['R','a'],['C','a2'],['L','b'],['R','b'],['L','d'],['R','d'],['C','e2'],['L','e'],['R','e']]
    };
    g.font = '68px serif';
    (layouts[rank] || []).forEach(function (p) {
      var y = p[1] === 'a2' ? h * 0.28 : p[1] === 'e2' ? h * 0.72 : rows[p[1]];
      g.fillText(glyph, cols[p[0]], y + 20);
    });
  }
  function cardBackTexture() {
    if (cardBackTex) return cardBackTex;
    cardBackTex = canvasTex(256, 360, function (g, w, h) {
      g.fillStyle = '#fdfbf6'; roundRect(g, 2, 2, w - 4, h - 4, 22); g.fill();
      var grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#5c0f22'); grad.addColorStop(1, '#2a0a2e');
      g.fillStyle = grad; roundRect(g, 14, 14, w - 28, h - 28, 16); g.fill();
      g.strokeStyle = '#c9a24d'; g.lineWidth = 3;
      roundRect(g, 24, 24, w - 48, h - 48, 12); g.stroke();
      g.strokeStyle = 'rgba(201,162,77,0.35)'; g.lineWidth = 1.5;
      for (var x = -h; x < w; x += 22) {
        g.beginPath(); g.moveTo(x, 14); g.lineTo(x + h, h - 14); g.stroke();
        g.beginPath(); g.moveTo(x + h, 14); g.lineTo(x, h - 14); g.stroke();
      }
      g.fillStyle = '#c9a24d'; g.textAlign = 'center';
      g.font = '64px Georgia, serif'; g.fillText('♠', w / 2, h / 2 + 6);
      g.font = '600 25px Georgia, serif'; g.fillText('VELVET ROYAL', w / 2, h / 2 + 48);
    });
    return cardBackTex;
  }
  function makeCard(card, wdt) {
    var w = wdt || 0.44, h = w * 1.4;
    var edge = mat(0xf3ead6, { roughness: 0.95 });
    // Unlit face/back: no specular glare washing out ranks and suits.
    var face = new THREE.MeshBasicMaterial({
      map: card ? cardFaceTexture(card) : cardBackTexture(),
      color: 0xe9e3d3, toneMapped: false });
    var back = new THREE.MeshBasicMaterial({
      map: cardBackTexture(), color: 0xd8d2c2, toneMapped: false });
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.014, h),
      [edge, edge, face, back, edge, edge]);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.card = card;
    return mesh;
  }
  function setCardFace(mesh, card) {
    mesh.material[2].map = cardFaceTexture(card);
    mesh.material[2].needsUpdate = true;
    mesh.userData.card = card;
  }

  // chips
  var CHIP_COLORS = [0xf2ede0, 0xb3122e, 0x2456a6, 0x1d1d22, 0x6c2a8c, 0xc9a24d];
  var chipMats = {};
  function chipMaterial(colorIdx) {
    if (chipMats[colorIdx]) return chipMats[colorIdx];
    var color = CHIP_COLORS[colorIdx];
    var hex = '#' + color.toString(16).padStart(6, '0');
    var side = new THREE.MeshStandardMaterial({ roughness: 0.4, map: canvasTex(256, 32, function (g, w, h) {
      g.fillStyle = hex; g.fillRect(0, 0, w, h);
      g.fillStyle = '#f7f2e4';
      for (var i = 0; i < 8; i++) g.fillRect(i * 32 + 10, 0, 9, h);
    }) });
    var top = new THREE.MeshStandardMaterial({ roughness: 0.4, map: canvasTex(128, 128, function (g, w, h) {
      g.fillStyle = hex; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#f7f2e4'; g.lineWidth = 7; g.setLineDash([16, 14]);
      g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
      g.fillStyle = 'rgba(247,242,228,0.92)'; g.textAlign = 'center';
      g.font = '34px Georgia, serif'; g.fillText('♠', 64, 78);
    }) });
    chipMats[colorIdx] = [side, top, top];
    return chipMats[colorIdx];
  }
  function chipColorFor(amount) {
    if (amount >= 25000) return 5;
    if (amount >= 5000) return 4;
    if (amount >= 1000) return 3;
    if (amount >= 500) return 2;
    if (amount >= 100) return 1;
    return 0;
  }
  // Build a small group of chip stacks representing `amount` (visual only).
  function makeChipStacks(amount) {
    var group = new THREE.Group();
    if (!amount || amount <= 0) return group;
    var columns = amount >= 3000 ? 4 : amount >= 300 ? 3 : 2;
    var totalChips = Math.max(3, Math.min(22, Math.round(3 + Math.log10(amount + 1) * 5)));
    var perCol = Math.ceil(totalChips / columns);
    var baseColor = chipColorFor(amount);
    for (var c = 0; c < columns; c++) {
      var n = Math.min(perCol, totalChips - c * perCol);
      var angle = c / columns * Math.PI * 2 + 0.6;
      var cx = columns === 1 ? 0 : Math.cos(angle) * 0.13;
      var cz = columns === 1 ? 0 : Math.sin(angle) * 0.13;
      for (var i = 0; i < n; i++) {
        var chip = new THREE.Mesh(
          new THREE.CylinderGeometry(0.078, 0.078, 0.024, 22),
          chipMaterial((baseColor + (i % 5 === 4 ? 1 : 0)) % CHIP_COLORS.length));
        chip.position.set(cx + (Math.random() - 0.5) * 0.008, 0.015 + i * 0.027, cz + (Math.random() - 0.5) * 0.008);
        chip.rotation.y = Math.random() * Math.PI;
        chip.receiveShadow = true;
        group.add(chip);
      }
    }
    return group;
  }

  // ---------- room & table ----------
  function buildRoom() {
    var room = new THREE.Group();
    var floor = new THREE.Mesh(new THREE.CircleGeometry(15, 48),
      new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.35, metalness: 0.08 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    room.add(floor);

    var rug = new THREE.Mesh(new THREE.CircleGeometry(1, 48),
      new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 }));
    rug.rotation.x = -Math.PI / 2; rug.position.y = 0.012;
    rug.scale.set(5.6, 3.9, 1); rug.receiveShadow = true;
    room.add(rug);

    venueMats.wall = new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.9, side: THREE.BackSide });
    var wall = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 13.5, 7.5, 48, 1, true), venueMats.wall);
    wall.position.y = 3.75;
    room.add(wall);

    var ceiling = new THREE.Mesh(new THREE.CircleGeometry(13.5, 48), mat(0x17121c, { roughness: 0.95 }));
    ceiling.rotation.x = Math.PI / 2; ceiling.position.y = 7.5;
    room.add(ceiling);
    // recessed ceiling lights
    var lightMat = new THREE.MeshBasicMaterial({ color: 0xffe6b0 });
    for (var i = 0; i < 14; i++) {
      var a = i / 14 * Math.PI * 2;
      var dot = new THREE.Mesh(new THREE.CircleGeometry(0.14, 16), lightMat);
      dot.rotation.x = Math.PI / 2;
      dot.position.set(Math.cos(a) * 8.5, 7.48, Math.sin(a) * 8.5);
      room.add(dot);
    }

    // columns around the back
    var columnMat = mat(0x3a2c34, { roughness: 0.55 });
    var goldMat = mat(0xc9a24d, { roughness: 0.3, metalness: 0.85 });
    for (var ci = 0; ci < 8; ci++) {
      var ca = Math.PI * (0.72 + ci * 0.16); // back arc (negative z side)
      var cx = Math.cos(ca) * 11.8, cz = -Math.abs(Math.sin(ca)) * 11.8 - 1.5;
      var col = new THREE.Group();
      var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 7.5, 18), columnMat);
      shaft.position.y = 3.75; col.add(shaft);
      [0.25, 7.15].forEach(function (y) {
        var ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.09, 10, 24), goldMat);
        ring.rotation.x = Math.PI / 2; ring.position.y = y; col.add(ring);
      });
      var sconce = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 12),
        new THREE.MeshBasicMaterial({ color: 0xffd98a }));
      sconce.position.set(0, 3.4, 0.55); col.add(sconce);
      col.position.set(cx, 0, cz);
      col.lookAt(0, 0, 0);
      room.add(col);
    }

    // ---- hotel decor: paintings, curtains, chandelier ----
    hotelGroup = new THREE.Group();
    var paintings = [['#2c3e63', '#0d1226'], ['#5c2434', '#1c0a14'], ['#274d3d', '#0a1a12']];
    paintings.forEach(function (cols, idx) {
      var px = (idx - 1) * 5.4;
      var frame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.5, 0.1), goldMat);
      frame.position.set(px, 3.6, -11.6);
      var art = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 2.26),
        new THREE.MeshBasicMaterial({ map: paintingTexture(cols[0], cols[1]), color: 0xd8d8d8 }));
      art.position.set(px, 3.6, -11.53);
      hotelGroup.add(frame, art);
    });
    // curtains
    var curtainTex = canvasTex(256, 256, function (g, w, h) {
      for (var x = 0; x < w; x++) {
        var v = 0.55 + 0.45 * Math.sin(x / w * Math.PI * 14);
        g.fillStyle = 'rgb(' + Math.round(96 * v + 30) + ',' + Math.round(16 * v + 6) + ',' + Math.round(30 * v + 10) + ')';
        g.fillRect(x, 0, 1, h);
      }
    });
    curtainTex.wrapS = THREE.RepeatWrapping;
    [-8.6, 8.6].forEach(function (x) {
      var curtain = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 7.2, 20, 1, true, 0, Math.PI),
        new THREE.MeshStandardMaterial({ map: curtainTex, roughness: 0.95, side: THREE.DoubleSide }));
      curtain.position.set(x, 3.6, -9.8);
      curtain.rotation.y = x < 0 ? 0.7 : -0.7 + Math.PI;
      hotelGroup.add(curtain);
    });
    // chandelier
    var chandelier = new THREE.Group();
    var stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.2, 8), goldMat);
    stem.position.y = 1.4; chandelier.add(stem);
    [[1.35, 0], [0.95, 0.42], [0.55, 0.8]].forEach(function (ringDef, ri) {
      var ring = new THREE.Mesh(new THREE.TorusGeometry(ringDef[0], 0.045, 10, 48), goldMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = ringDef[1];
      chandelier.add(ring);
      var count = 14 - ri * 3;
      for (var i = 0; i < count; i++) {
        var a = i / count * Math.PI * 2;
        var crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.075),
          new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffca7a, emissiveIntensity: 0.85, roughness: 0.15 }));
        crystal.position.set(Math.cos(a) * ringDef[0], ringDef[1] - 0.16, Math.sin(a) * ringDef[0]);
        chandelier.add(crystal);
        var bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0xffe9bb }));
        bulb.position.set(Math.cos(a) * ringDef[0], ringDef[1] + 0.13, Math.sin(a) * ringDef[0]);
        chandelier.add(bulb);
      }
    });
    chandelier.position.set(0, 3.68, -0.9);
    hotelGroup.add(chandelier);
    room.add(hotelGroup);

    // ---- vegas decor: slot machines + neon ----
    vegasGroup = new THREE.Group();
    var slotCols = ['#ff2e88', '#22d3ee', '#facc15', '#a78bfa', '#34d399'];
    for (var si = 0; si < 7; si++) {
      var sx = (si - 3) * 2.5;
      var machine = new THREE.Group();
      var body = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.15, 0.75), mat(0x14141e, { roughness: 0.35, metalness: 0.4 }));
      body.position.y = 1.08; machine.add(body);
      var screenTex = canvasTex(128, 160, function (g, w, h) {
        var grad = g.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, slotCols[si % slotCols.length]); grad.addColorStop(1, '#101024');
        g.fillStyle = grad; g.fillRect(0, 0, w, h);
        g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.font = 'bold 44px Georgia, serif';
        g.fillText('7 7 7', w / 2, 70);
        g.font = '20px Georgia, serif'; g.fillText('JACKPOT', w / 2, 112);
      });
      var screen = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 1.05),
        new THREE.MeshBasicMaterial({ map: screenTex }));
      screen.position.set(0, 1.42, 0.39); machine.add(screen);
      var sign = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.24, 0.1),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(slotCols[si % slotCols.length]) }));
      sign.position.set(0, 2.28, 0.3); machine.add(sign);
      machine.position.set(sx, 0, -10.6 - Math.abs(si - 3) * 0.35);
      machine.rotation.y = (si - 3) * -0.09;
      vegasGroup.add(machine);
    }
    // neon sign
    var neonTex = canvasTex(1024, 200, function (g, w, h) {
      g.clearRect(0, 0, w, h);
      g.textAlign = 'center';
      g.shadowColor = '#ff2e88'; g.shadowBlur = 34;
      g.strokeStyle = '#ffd7ec'; g.lineWidth = 4;
      g.font = '600 104px Georgia, serif';
      g.strokeText('VELVET ROYAL', w / 2, 128);
      g.shadowColor = '#22d3ee'; g.shadowBlur = 22;
      g.strokeStyle = '#cffafe'; g.lineWidth = 2.5;
      g.font = '44px Georgia, serif';
      g.strokeText('♠  LAS VEGAS  ♠', w / 2, 182);
    });
    var neon = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 1.68),
      new THREE.MeshBasicMaterial({ map: neonTex, transparent: true }));
    neon.position.set(0, 5.1, -11.4);
    vegasGroup.add(neon);
    // neon floor strips
    [-6.5, 6.5].forEach(function (x, i) {
      var strip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 13),
        new THREE.MeshBasicMaterial({ color: i ? 0x22d3ee : 0xff2e88 }));
      strip.position.set(x, 0.03, -3);
      vegasGroup.add(strip);
    });
    vegasGroup.visible = false;
    room.add(vegasGroup);

    // gold dust motes
    var dustGeo = new THREE.BufferGeometry();
    var positions = new Float32Array(260 * 3);
    for (var di = 0; di < 260; di++) {
      positions[di * 3] = (Math.random() - 0.5) * 13;
      positions[di * 3 + 1] = 0.6 + Math.random() * 4.4;
      positions[di * 3 + 2] = (Math.random() - 0.5) * 10;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      color: 0xe8c87a, size: 0.035, transparent: true, opacity: 0.55, depthWrite: false }));
    room.add(dust);
    return room;
  }

  function buildTable() {
    var table = new THREE.Group();
    venueMats.rim = new THREE.MeshStandardMaterial({
      map: woodTexture('#4a2413', '20,8,2'), roughness: 0.32, metalness: 0.1 });
    venueMats.felt = new THREE.MeshStandardMaterial({
      map: feltTexture('#14532d', 'rgba(220,190,110,0.9)'), roughness: 0.96 });
    // body
    var shape = new THREE.Shape();
    shape.absellipse(0, 0, TABLE_RX + 0.28, TABLE_RZ + 0.28, 0, Math.PI * 2);
    var bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 64 });
    var body = new THREE.Mesh(bodyGeo, venueMats.rim);
    body.rotation.x = Math.PI / 2;
    body.position.y = TABLE_Y - 0.07;
    body.castShadow = true; body.receiveShadow = true;
    table.add(body);
    // felt top
    var feltShape = new THREE.Shape();
    feltShape.absellipse(0, 0, TABLE_RX, TABLE_RZ, 0, Math.PI * 2);
    var felt = new THREE.Mesh(new THREE.ShapeGeometry(feltShape, 64), venueMats.felt);
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = TABLE_Y + 0.025;
    felt.receiveShadow = true;
    // ShapeGeometry UVs are in shape coords; remap to 0..1
    var uv = felt.geometry.attributes.uv;
    for (var i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i) / (TABLE_RX * 2) + 0.5, uv.getY(i) / (TABLE_RZ * 2) + 0.5);
    table.add(felt);
    // padded leather rail
    venueMats.rail = mat(0x4a1020, { roughness: 0.55 });
    var rail = ellipseTube(TABLE_RX + 0.2, TABLE_RZ + 0.2, 0.14, venueMats.rail, TABLE_Y + 0.05);
    rail.scale.y = 0.62;
    table.add(rail);
    // brass inlay ring
    table.add(ellipseTube(TABLE_RX - 0.05, TABLE_RZ - 0.05, 0.016,
      mat(0xc9a24d, { roughness: 0.25, metalness: 0.9 }), TABLE_Y + 0.03));
    // pedestals
    [-1.7, 1.7].forEach(function (x) {
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.52, TABLE_Y - 0.08, 20), venueMats.rim);
      leg.position.set(x, (TABLE_Y - 0.08) / 2, 0);
      leg.castShadow = true;
      var foot = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.8, 0.1, 24), venueMats.rim);
      foot.position.set(x, 0.05, 0);
      table.add(leg, foot);
    });
    table.add(ellipseTube(TABLE_RX + 0.52, TABLE_RZ + 0.52, 0.035,
      mat(0xc9a24d, { roughness: 0.3, metalness: 0.9 }), 0.32));

    // deck stack (dealer tray)
    deckMesh = new THREE.Group();
    for (var di = 0; di < 9; di++) {
      var dc = makeCard(null, 0.4);
      dc.position.y = di * 0.016;
      dc.rotation.y = (Math.random() - 0.5) * 0.05;
      deckMesh.add(dc);
    }
    var tray = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.74),
      mat(0x2b2b30, { roughness: 0.35, metalness: 0.5 }));
    tray.position.y = -0.03;
    deckMesh.add(tray);
    deckMesh.position.set(2.15, TABLE_Y + 0.06, -0.85);
    deckMesh.rotation.y = -0.35;
    table.add(deckMesh);

    // dealer button
    var buttonTex = canvasTex(128, 128, function (g) {
      g.fillStyle = '#f7f2e4'; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#c9a24d'; g.lineWidth = 6;
      g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#3d0f1c'; g.textAlign = 'center';
      g.font = 'bold 62px Georgia, serif'; g.fillText('D', 64, 86);
    });
    buttonMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.035, 28),
      [mat(0xe8e0cf), new THREE.MeshStandardMaterial({ map: buttonTex, roughness: 0.4 }), mat(0xe8e0cf)]);
    buttonMesh.castShadow = true;
    buttonMesh.visible = false;
    table.add(buttonMesh);

    // active-player glow ring
    activeRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.022, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.9 }));
    activeRing.rotation.x = Math.PI / 2;
    activeRing.visible = false;
    table.add(activeRing);

    boardGroup = new THREE.Group(); table.add(boardGroup);
    potGroup = new THREE.Group();
    potGroup.position.set(0, TABLE_Y + 0.03, 0.62);
    table.add(potGroup);
    return table;
  }

  // ---------- avatars ----------
  function buildAvatar(preset) {
    var skin = mat(preset.skin, { roughness: 0.55 });
    var hairMat = mat(preset.hair, { roughness: 0.8 });
    var suit = mat(preset.suit, { roughness: 0.7 });
    var shirt = mat(preset.shirt, { roughness: 0.8 });
    var gold = mat(0xc9a24d, { roughness: 0.25, metalness: 0.9 });
    var g = new THREE.Group();

    // torso (seated): tapered cylinder + shoulders + shirt front + lapels
    var torso = new THREE.Group();
    var chest = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.36, 0.78, 20), suit);
    chest.position.y = 0.39; chest.scale.z = 0.78; chest.castShadow = true;
    torso.add(chest);
    var shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.31, 20, 14), suit);
    shoulders.position.y = 0.76; shoulders.scale.set(1.18, 0.48, 0.8); shoulders.castShadow = true;
    torso.add(shoulders);
    var front = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.62, 14, 1, false, -0.7, 1.4), shirt);
    front.position.set(0, 0.44, 0.1); front.scale.z = 0.8;
    torso.add(front);
    [-1, 1].forEach(function (side) {
      var lapel = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.03), suit);
      lapel.position.set(side * 0.14, 0.58, 0.235);
      lapel.rotation.z = side * 0.38; lapel.rotation.x = -0.12;
      torso.add(lapel);
    });
    if (preset.accessory === 'bowtie') {
      [-1, 1].forEach(function (side) {
        var wing = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.11, 4), mat(0xb3122e));
        wing.position.set(side * 0.06, 0.8, 0.26);
        wing.rotation.z = side * Math.PI / 2;
        torso.add(wing);
      });
    } else if (preset.accessory !== 'necklace') {
      var tie = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.38, 0.025), mat(0x6e1423, { roughness: 0.6 }));
      tie.position.set(0, 0.52, 0.265); tie.rotation.x = -0.08;
      torso.add(tie);
    }
    if (preset.accessory === 'necklace') {
      var necklace = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.016, 8, 28), gold);
      necklace.position.set(0, 0.74, 0.16); necklace.rotation.x = 1.15;
      torso.add(necklace);
      var gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.045),
        new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x2563eb, emissiveIntensity: 0.7, roughness: 0.1 }));
      gem.position.set(0, 0.6, 0.27);
      torso.add(gem);
    }
    torso.position.y = 0.98;
    g.add(torso);

    // head
    var head = new THREE.Group();
    var skull = new THREE.Mesh(new THREE.SphereGeometry(0.215, 24, 18), skin);
    skull.scale.set(0.92, 1.08, 0.98); skull.castShadow = true;
    head.add(skull);
    var jaw = new THREE.Mesh(new THREE.SphereGeometry(0.15, 18, 12), skin);
    jaw.position.set(0, -0.13, 0.045); jaw.scale.set(0.9, 0.8, 0.9);
    head.add(jaw);
    var nose = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 10), skin);
    nose.position.set(0, -0.03, 0.21); nose.rotation.x = 1.35;
    head.add(nose);
    [-1, 1].forEach(function (side) {
      var ear = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skin);
      ear.position.set(side * 0.2, -0.02, 0); ear.scale.set(0.45, 0.8, 0.6);
      head.add(ear);
      var eyeWhite = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), mat(0xffffff, { roughness: 0.25 }));
      eyeWhite.position.set(side * 0.078, 0.035, 0.185); eyeWhite.scale.z = 0.55;
      head.add(eyeWhite);
      var iris = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), mat(0x241a12, { roughness: 0.2 }));
      iris.position.set(side * 0.078, 0.035, 0.212);
      head.add(iris);
      var brow = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.016, 0.02), hairMat);
      brow.position.set(side * 0.08, 0.105, 0.195); brow.rotation.z = side * -0.12;
      head.add(brow);
      if (preset.accessory === 'earrings') {
        var earring = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), gold);
        earring.position.set(side * 0.205, -0.12, 0);
        head.add(earring);
      }
    });
    var mouth = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.011, 8, 18, Math.PI), mat(0x9c4a3c, { roughness: 0.6 }));
    mouth.position.set(0, -0.125, 0.185); mouth.rotation.z = Math.PI; mouth.rotation.x = -0.25;
    head.add(mouth);
    // hair styles
    var style = preset.hairStyle;
    if (style !== 'bald') {
      var cap = new THREE.Mesh(new THREE.SphereGeometry(0.228, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat);
      cap.position.set(0, 0.055, -0.03); cap.scale.set(0.95, 1.05, 1.0); cap.rotation.x = -0.22; cap.castShadow = true;
      head.add(cap);
    } else {
      [-1, 1].forEach(function (side) {
        var sideHair = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), hairMat);
        sideHair.position.set(side * 0.17, 0.05, -0.05); sideHair.scale.set(0.5, 0.9, 1.1);
        head.add(sideHair);
      });
    }
    if (style === 'long' || style === 'waves') {
      var back = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.26, 0.62, 16, 1, false, Math.PI * 0.55, Math.PI * 0.9), hairMat);
      back.position.set(0, -0.28, -0.05); back.castShadow = true;
      head.add(back);
      [-1, 1].forEach(function (side) {
        var strand = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.04, 0.5, 10), hairMat);
        strand.position.set(side * 0.215, -0.24, -0.01);
        strand.rotation.z = side * 0.1;
        head.add(strand);
      });
    }
    if (style === 'bun') {
      var bun = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), hairMat);
      bun.position.set(0, 0.24, -0.14); bun.castShadow = true;
      head.add(bun);
      var pin = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), gold);
      pin.position.set(0.09, 0.28, -0.16);
      head.add(pin);
    }
    if (style === 'spiky') {
      for (var si = 0; si < 7; si++) {
        var spike = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.17, 8), hairMat);
        var sa = (si / 6 - 0.5) * 1.7;
        spike.position.set(Math.sin(sa) * 0.15, 0.24, Math.cos(sa) * 0.1 - 0.04);
        spike.rotation.z = -Math.sin(sa) * 0.55; spike.rotation.x = -0.25;
        head.add(spike);
      }
    }
    if (style === 'hat') {
      var brim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.03, 28), mat(0x241a20, { roughness: 0.6 }));
      brim.position.y = 0.16; brim.castShadow = true;
      var crown = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.2, 24), mat(0x2c2028, { roughness: 0.6 }));
      crown.position.y = 0.27; crown.castShadow = true;
      var band = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.22, 0.055, 24), mat(0xb3122e));
      band.position.y = 0.2;
      head.add(brim, crown, band);
    }
    if (preset.accessory === 'sunglasses' || preset.accessory === 'glasses') {
      var lensMat = preset.accessory === 'sunglasses'
        ? mat(0x0c0c10, { roughness: 0.12, metalness: 0.5 })
        : new THREE.MeshStandardMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.32, roughness: 0.1 });
      [-1, 1].forEach(function (side) {
        var lens = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.085, 0.018), lensMat);
        lens.position.set(side * 0.082, 0.035, 0.205);
        head.add(lens);
        var temple = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.2), mat(0x1c1c22));
        temple.position.set(side * 0.15, 0.06, 0.11);
        head.add(temple);
      });
      var bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.016, 0.016), mat(0x1c1c22));
      bridge.position.set(0, 0.055, 0.21);
      head.add(bridge);
    }
    head.position.y = 2.02;
    g.add(head);

    // arms: shoulder pivots, forearms reaching to the table edge
    var arms = [];
    [-1, 1].forEach(function (side) {
      var arm = new THREE.Group();
      arm.position.set(side * 0.34, 1.68, 0.02);
      var elbow = new THREE.Vector3(side * 0.1, -0.42, 0.14);
      var handPos = new THREE.Vector3(side * -0.04, -0.6, 0.62);
      arm.add(limb(new THREE.Vector3(0, 0, 0), elbow, 0.095, suit));
      arm.add(limb(elbow, handPos, 0.07, suit));
      var cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.09, 12), shirt);
      cuff.position.copy(handPos).lerp(elbow, 0.18);
      cuff.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
        new THREE.Vector3().subVectors(handPos, elbow).normalize());
      arm.add(cuff);
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), skin);
      hand.position.copy(handPos); hand.scale.set(0.85, 0.55, 1.25); hand.castShadow = true;
      arm.add(hand);
      g.add(arm);
      arms.push(arm);
    });

    // seated legs (mostly hidden by table, visible at side seats)
    [-1, 1].forEach(function (side) {
      var thigh = limb(new THREE.Vector3(side * 0.17, 0.95, 0.05),
        new THREE.Vector3(side * 0.2, 0.88, 0.52), 0.11, suit);
      var shin = limb(new THREE.Vector3(side * 0.2, 0.88, 0.52),
        new THREE.Vector3(side * 0.2, 0.08, 0.5), 0.085, suit);
      var shoe = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.07, 0.3), mat(0x1a1210, { roughness: 0.35 }));
      shoe.position.set(side * 0.2, 0.045, 0.6);
      g.add(thigh, shin, shoe);
    });

    g.userData = { head: head, torso: torso, arms: arms, preset: preset, phase: Math.random() * 10, reaction: null, reactionT: 0 };
    return g;
  }

  function buildChair() {
    var chair = new THREE.Group();
    var leather = mat(0x4a1020, { roughness: 0.5 });
    var wood = mat(0x3a2012, { roughness: 0.4 });
    var seat = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.14, 24), leather);
    seat.position.y = 0.86; seat.castShadow = true;
    var back = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.95, 24, 1, true, Math.PI * 0.72, Math.PI * 0.56),
      new THREE.MeshStandardMaterial({ color: 0x4a1020, roughness: 0.5, side: THREE.DoubleSide }));
    back.position.set(0, 1.42, -0.06);
    var backTop = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.035, 8, 24, Math.PI * 0.56), wood);
    backTop.rotation.x = Math.PI / 2; backTop.rotation.z = Math.PI * 0.72;
    backTop.position.set(0, 1.9, -0.06);
    var post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.8, 12), wood);
    post.position.y = 0.45;
    var base = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.46, 0.07, 24), wood);
    base.position.y = 0.04;
    chair.add(seat, back, backTop, post, base);
    return chair;
  }

  function buildSeats() {
    seats = [];
    for (var slot = 0; slot < 6; slot++) {
      var pos = seatPos(slot);
      var group = new THREE.Group();
      group.position.copy(pos);
      group.rotation.y = Math.atan2(-pos.x, -pos.z);
      scene.add(group);
      var chair = buildChair();
      chair.position.z = -0.18;
      group.add(chair);
      var labelAnchor = new THREE.Object3D();
      labelAnchor.position.set(0, 2.62, 0);
      group.add(labelAnchor);
      seats.push({
        slot: slot, group: group, chair: chair, avatar: null, presetIdx: -1,
        labelAnchor: labelAnchor, cards: [], betGroup: null, stackGroup: null,
        folded: false, occupied: false
      });
    }
    // hero hands + sleeves at the bottom of the view
    heroHands = new THREE.Group();
    scene.add(heroHands);
  }
  function setHeroSleeves(presetIdx) {
    while (heroHands.children.length) heroHands.remove(heroHands.children[0]);
    var preset = AVATAR_PRESETS[presetIdx % AVATAR_PRESETS.length];
    var suit = mat(preset.suit, { roughness: 0.7 });
    var skin = mat(preset.skin, { roughness: 0.55 });
    [-1, 1].forEach(function (side) {
      var shoulder = new THREE.Vector3(side * 1.75, -0.25, 4.15);
      var elbow = new THREE.Vector3(side * 1.08, 0.68, 3.2);
      var wrist = new THREE.Vector3(side * 0.6, TABLE_Y + 0.07, 2.45);
      heroHands.add(limb(shoulder, elbow, 0.1, suit));
      heroHands.add(limb(elbow, wrist, 0.078, suit));
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 10), skin);
      hand.position.copy(wrist).add(new THREE.Vector3(side * -0.04, 0.0, -0.13));
      hand.scale.set(0.85, 0.45, 1.35); hand.castShadow = true;
      heroHands.add(hand);
    });
  }

  // ---------- init / venue ----------
  function init(container) {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x120a14);
    scene.fog = new THREE.Fog(0x120a14, 16, 30);
    camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 60);
    camera.position.set(0, 2.42, 5.15);
    camera.lookAt(0, 1.02, -0.55);

    scene.add(new THREE.HemisphereLight(0xffe8c8, 0x35202e, 0.85));
    var spot = new THREE.SpotLight(0xffdfae, 1.75, 22, 0.78, 0.45, 1.2);
    spot.position.set(0, 5.6, 0.6);
    spot.target.position.set(0, TABLE_Y, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    scene.add(spot, spot.target);
    var fill = new THREE.PointLight(0xffc98a, 0.8, 16, 1.6);
    fill.position.set(0, 3.2, 4.2);
    scene.add(fill);
    var rim = new THREE.DirectionalLight(0x9db8ff, 0.32);
    rim.position.set(-6, 5, -8);
    scene.add(rim);
    venueMats.spot = spot; venueMats.fill = fill;

    scene.add(buildRoom());
    scene.add(buildTable());
    buildSeats();
    heroCardGroup = new THREE.Group();
    scene.add(heroCardGroup);
    setHeroSleeves(0);

    clock = new THREE.Clock();
    resize();
    window.addEventListener('resize', resize);
    renderer.setAnimationLoop(tick);
  }

  function setQuality(level) {
    if (!renderer) return;
    if (level === 'low') {
      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = false;
    } else if (level === 'high') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.shadowMap.enabled = true;
    }
    scene.traverse(function (obj) {
      if (obj.material) obj.material.needsUpdate = true;
    });
    resize();
  }
  function resize() {
    if (!renderer) return;
    var w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // pull back a little in portrait so the whole table stays readable
    var portrait = camera.aspect < 1.15;
    camera.position.set(0, portrait ? 3.1 : 2.42, portrait ? 6.6 : 5.15);
    camera.fov = portrait ? 62 : 54;
    camera.lookAt(0, 1.02, -0.55);
    camera.updateProjectionMatrix();
  }

  function setVenue(name) {
    venue = name;
    var vegas = name === 'vegas';
    hotelGroup.visible = !vegas;
    vegasGroup.visible = vegas;
    venueMats.felt.map = feltTexture(vegas ? '#0e4d5c' : '#14532d',
      vegas ? 'rgba(125,240,255,0.9)' : 'rgba(220,190,110,0.9)');
    venueMats.felt.needsUpdate = true;
    venueMats.rail.color.set(vegas ? 0x14141e : 0x4a1020);
    venueMats.wall.color.set(vegas ? 0x8a90c8 : 0xffffff);
    scene.background.set(vegas ? 0x070714 : 0x120a14);
    scene.fog.color.set(vegas ? 0x070714 : 0x120a14);
    venueMats.spot.color.set(vegas ? 0xcfe8ff : 0xffdfae);
    venueMats.fill.color.set(vegas ? 0xff9ecb : 0xffc98a);
  }

  // ---------- seat visuals ----------
  function setSeatAvatar(slot, presetIdx) {
    var seat = seats[slot];
    if (seat.avatar) { seat.group.remove(seat.avatar); seat.avatar = null; }
    seat.occupied = presetIdx !== null && presetIdx !== undefined;
    seat.presetIdx = seat.occupied ? presetIdx : -1;
    seat.chair.visible = slot !== 0 && seat.occupied;
    if (seat.occupied && slot !== 0) {
      seat.avatar = buildAvatar(AVATAR_PRESETS[presetIdx % AVATAR_PRESETS.length]);
      seat.group.add(seat.avatar);
    }
    if (slot === 0 && seat.occupied) setHeroSleeves(presetIdx);
  }
  function clearGroup(group) {
    if (!group) return;
    while (group.children.length) group.remove(group.children[0]);
  }
  function setStackChips(slot, amount) {
    var seat = seats[slot];
    if (seat.stackGroup) { scene.remove(seat.stackGroup); }
    seat.stackGroup = makeChipStacks(amount);
    var p = feltPos(slot, 0.9);
    var a = SLOT_ANGLES[slot] * Math.PI / 180;
    p.x += Math.cos(a + Math.PI / 2) * 0.42;
    p.z += Math.sin(a + Math.PI / 2) * 0.42;
    if (slot === 0) { p.x = -1.55; p.z = 1.55; }
    seat.stackGroup.position.copy(p);
    scene.add(seat.stackGroup);
  }
  function setBetChips(slot, amount, animate) {
    var seat = seats[slot];
    var old = seat.betGroup;
    if (old) scene.remove(old);
    seat.betGroup = null;
    if (!amount) return Promise.resolve();
    var chips = makeChipStacks(amount);
    var target = feltPos(slot, 0.62);
    if (slot === 0) target.set(0.85, TABLE_Y + 0.03, 1.28);
    chips.position.copy(target);
    scene.add(chips);
    seat.betGroup = chips;
    if (animate && seat.stackGroup) {
      var from = seat.stackGroup.position.clone();
      chips.position.copy(from);
      return tween(0.45, function (k) {
        chips.position.lerpVectors(from, target, k);
        chips.position.y = target.y + Math.sin(k * Math.PI) * 0.22;
      }, easeOut);
    }
    return Promise.resolve();
  }
  function collectBetsToPot() {
    var moves = [];
    seats.forEach(function (seat) {
      if (!seat.betGroup) return;
      var chips = seat.betGroup;
      seat.betGroup = null;
      var from = chips.position.clone();
      var target = potGroup.position.clone();
      moves.push(tween(0.55, function (k) {
        chips.position.lerpVectors(from, target, k);
        chips.position.y = target.y + Math.sin(k * Math.PI) * 0.18;
        chips.scale.setScalar(1 - k * 0.25);
      }, easeInOut).then(function () { scene.remove(chips); }));
    });
    return Promise.all(moves);
  }
  function setPotChips(amount) {
    clearGroup(potGroup);
    if (amount > 0) potGroup.add(makeChipStacks(amount));
  }
  function awardPotTo(slot, amount) {
    var seat = seats[slot];
    var chips = makeChipStacks(amount);
    chips.position.copy(potGroup.position);
    scene.add(chips);
    clearGroup(potGroup);
    var target = seat.stackGroup ? seat.stackGroup.position.clone() : feltPos(slot, 0.85);
    return tween(0.8, function (k) {
      chips.position.lerpVectors(potGroup.position, target, k);
      chips.position.y = target.y + Math.sin(k * Math.PI) * 0.35;
    }, easeInOut).then(function () { scene.remove(chips); });
  }
  function moveButton(slot) {
    if (slot === null || slot === undefined) { buttonMesh.visible = false; return Promise.resolve(); }
    var target = feltPos(slot, 0.8);
    var a = SLOT_ANGLES[slot] * Math.PI / 180;
    target.x += Math.cos(a - Math.PI / 2) * 0.45;
    target.z += Math.sin(a - Math.PI / 2) * 0.45;
    target.y = TABLE_Y + 0.055;
    if (slot === 0) target.set(-0.95, TABLE_Y + 0.055, 1.5);
    if (!buttonMesh.visible) {
      buttonMesh.visible = true;
      buttonMesh.position.copy(target);
      return Promise.resolve();
    }
    var from = buttonMesh.position.clone();
    return tween(0.5, function (k) {
      buttonMesh.position.lerpVectors(from, target, k);
      buttonMesh.position.y = target.y + Math.sin(k * Math.PI) * 0.3;
      buttonMesh.rotation.y = k * Math.PI * 2;
    });
  }
  function setActiveSlot(slot) {
    if (slot === null || slot === undefined) { activeRing.visible = false; return; }
    var p = feltPos(slot, 0.74);
    if (slot === 0) p.set(0, TABLE_Y + 0.045, 1.62);
    activeRing.position.set(p.x, TABLE_Y + 0.045, p.z);
    activeRing.visible = true;
  }

  // ---------- cards ----------
  function clearCards() {
    seats.forEach(function (seat) {
      seat.cards.forEach(function (c) { scene.remove(c); });
      seat.cards = [];
      seat.folded = false;
      if (seat.avatar) seat.avatar.rotation.x = 0;
    });
    boardCards.forEach(function (c) { boardGroup.remove(c); });
    boardCards = [];
    heroCards.forEach(function (c) { heroCardGroup.remove(c); });
    heroCards = [];
    if (heroCardGroup) heroCardGroup.position.x = 0;
  }
  function flyCard(mesh, toPos, toRotY, dur) {
    var from = deckMesh.position.clone(); from.y += 0.18;
    mesh.position.copy(from);
    mesh.rotation.set(0, deckMesh.rotation.y, 0);
    scene.add(mesh);
    return tween(dur || 0.42, function (k) {
      mesh.position.lerpVectors(from, toPos, k);
      mesh.position.y = toPos.y + Math.sin(k * Math.PI) * 0.5 + (1 - k) * 0.15;
      mesh.rotation.y = deckMesh.rotation.y + (toRotY - deckMesh.rotation.y) * k;
      mesh.rotation.z = Math.sin(k * Math.PI) * 0.6;
    }, easeOut).then(function () {
      mesh.position.copy(toPos);
      mesh.rotation.set(0, toRotY, 0);
    });
  }
  // deal hole cards to occupied slots; hero cards flip face-up toward camera
  function dealHoleCards(slotCards, heroHole) {
    clearCards();
    var jobs = [];
    var order = Object.keys(slotCards).map(Number).sort(function (a, b) { return a - b; });
    var delayMs = 0;
    for (var round = 0; round < 2; round++) {
      order.forEach(function (slot) {
        if (slot === 0) return;
        (function (slot, round, d) {
          var card = makeCard(null, 0.36);
          seats[slot].cards.push(card);
          var base = feltPos(slot, 0.8);
          var a = SLOT_ANGLES[slot] * Math.PI / 180;
          var side = round === 0 ? -0.14 : 0.14;
          var target = base.clone();
          target.x += Math.cos(a + Math.PI / 2) * side;
          target.z += Math.sin(a + Math.PI / 2) * side;
          target.y = TABLE_Y + 0.045 + round * 0.004;
          var rotY = Math.atan2(-Math.cos(a), -Math.sin(a)) + (round ? 0.14 : -0.14);
          jobs.push(delay(d).then(function () { return flyCard(card, target, rotY); }));
        })(slot, round, delayMs);
        delayMs += 95;
      });
    }
    // hero cards: larger, fanned, tilted up toward camera
    heroHole.forEach(function (cardData, i) {
      var card = makeCard(cardData, 0.5);
      heroCards.push(card);
      heroCardGroup.add(card);
      var target = new THREE.Vector3(i === 0 ? -0.3 : 0.3, TABLE_Y + 0.3, 2.32);
      var from = deckMesh.position.clone(); from.y += 0.2;
      card.position.copy(from);
      card.rotation.set(-1.2, 0, 0);
      jobs.push(delay(delayMs + i * 160).then(function () {
        return tween(0.55, function (k) {
          card.position.lerpVectors(from, target, k);
          card.position.y = target.y + Math.sin(k * Math.PI) * 0.45;
          card.rotation.x = -1.2 + k * 1.82; // ends tilted up toward camera, face visible
          card.rotation.z = (i === 0 ? 0.1 : -0.1) * k;
        }, easeOut);
      }));
    });
    return Promise.all(jobs);
  }
  function showBoard(cards, fromIndex) {
    var jobs = [];
    for (var i = fromIndex; i < cards.length; i++) {
      (function (i) {
        var card = makeCard(null, 0.56);
        var target = new THREE.Vector3((i - 2) * 0.64, TABLE_Y + 0.34, -0.05);
        boardCards[i] = card;
        jobs.push(delay((i - fromIndex) * 220).then(function () {
          return flyCard(card, target, 0, 0.4);
        }).then(function () {
          scene.remove(card);
          boardGroup.add(card);
          card.position.copy(target);
          // flip reveal
          return tween(0.46, function (k) {
            card.rotation.x = -Math.sin(k * Math.PI) * 1.45;
            card.position.y = target.y + Math.sin(k * Math.PI) * 0.34;
            card.position.z = target.z + Math.sin(k * Math.PI) * 0.12;
            if (k > 0.5 && !card.userData.revealed) {
              card.userData.revealed = true;
              setCardFace(card, cards[i]);
            }
          }, easeInOut).then(function () {
            card.rotation.set(0.85, 0, 0); // propped toward the hero: readable, clear of people/chips
            card.position.copy(target);
          });
        }));
      })(i);
    }
    return Promise.all(jobs);
  }
  function revealSeatCards(slot, hole) {
    var seat = seats[slot];
    var jobs = seat.cards.map(function (card, i) {
      var base = card.position.clone();
      var baseRotY = card.rotation.y;
      return tween(0.52, function (k) {
        card.rotation.x = -Math.sin(k * Math.PI) * 1.45;
        card.position.y = base.y + Math.sin(k * Math.PI) * 0.34;
        if (k > 0.5 && !card.userData.revealed) {
          card.userData.revealed = true;
          setCardFace(card, hole[i]);
        }
      }).then(function () {
        card.rotation.set(0, baseRotY, 0);
        card.position.y = base.y;
        card.scale.setScalar(1.22);
      });
    });
    return Promise.all(jobs);
  }
  function muckSeatCards(slot) {
    var seat = seats[slot];
    seat.folded = true;
    var jobs = seat.cards.map(function (card) {
      var from = card.position.clone();
      var target = new THREE.Vector3(1.7, TABLE_Y + 0.05, -0.5);
      return tween(0.45, function (k) {
        card.position.lerpVectors(from, target, k);
        card.position.y = target.y + Math.sin(k * Math.PI) * 0.22;
        card.rotation.y += 0.12;
      }, easeInOut).then(function () { card.visible = false; });
    });
    return Promise.all(jobs);
  }
  function shiftHeroCards(x) {
    if (!heroCardGroup) return;
    var from = heroCardGroup.position.x;
    tween(0.35, function (k) { heroCardGroup.position.x = from + (x - from) * k; }, easeOut);
  }
  function highlightHeroCards(win) {
    heroCards.forEach(function (card) {
      card.material[2].color.setHex(win ? 0xffe9a8 : 0xe9e3d3);
    });
  }

  // ---------- reactions & confetti ----------
  function reaction(slot, type) {
    var seat = seats[slot];
    if (!seat || !seat.avatar) return;
    seat.avatar.userData.reaction = type;
    seat.avatar.userData.reactionT = 0;
  }
  function burstConfetti(origin) {
    if (confetti) scene.remove(confetti.points);
    var count = 420;
    var positions = new Float32Array(count * 3);
    var colors = new Float32Array(count * 3);
    var velocities = [];
    var palette = [[1, 0.82, 0.3], [0.85, 0.15, 0.25], [0.97, 0.94, 0.88], [0.2, 0.75, 0.55]];
    for (var i = 0; i < count; i++) {
      positions[i * 3] = origin.x; positions[i * 3 + 1] = origin.y; positions[i * 3 + 2] = origin.z;
      var c = palette[i % palette.length];
      colors[i * 3] = c[0]; colors[i * 3 + 1] = c[1]; colors[i * 3 + 2] = c[2];
      var a = Math.random() * Math.PI * 2, sp = 1.2 + Math.random() * 2.6;
      velocities.push(new THREE.Vector3(Math.cos(a) * sp, 2.6 + Math.random() * 2.4, Math.sin(a) * sp));
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    var points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.07, vertexColors: true, transparent: true, opacity: 1, depthWrite: false }));
    scene.add(points);
    confetti = { points: points, velocities: velocities, t: 0 };
  }

  // ---------- main loop ----------
  function tick() {
    var dt = Math.min(clock.getDelta(), 0.25);
    elapsed += dt;
    // tweens
    for (var i = tweens.length - 1; i >= 0; i--) {
      var tw = tweens[i];
      tw.t += dt;
      var k = Math.min(1, tw.t / tw.dur);
      tw.fn(tw.ease(k));
      if (k >= 1) { tweens.splice(i, 1); tw.resolve(); }
    }
    // idle avatar motion + reactions
    seats.forEach(function (seat) {
      if (!seat.avatar) return;
      var u = seat.avatar.userData;
      var t = elapsed + u.phase;
      u.torso.position.y = 0.98 + Math.sin(t * 1.6) * 0.012;
      u.head.position.y = 2.02 + Math.sin(t * 1.6 + 0.4) * 0.014;
      u.head.rotation.y = Math.sin(t * 0.45) * 0.16;
      u.head.rotation.z = Math.sin(t * 0.7) * 0.03;
      seat.avatar.rotation.x = seat.folded ? -0.07 : 0;
      u.arms[0].rotation.x = Math.sin(t * 1.6) * 0.03;
      u.arms[1].rotation.x = Math.cos(t * 1.4) * 0.03;
      if (u.reaction) {
        u.reactionT += dt;
        var rt = u.reactionT;
        if (u.reaction === 'win') {
          var bounce = Math.abs(Math.sin(rt * 7)) * Math.max(0, 1 - rt / 1.6);
          seat.avatar.position.y = bounce * 0.14;
          u.arms[0].rotation.x = -2.4 * Math.min(1, rt * 4) * Math.max(0, 1 - Math.max(0, rt - 1.3) * 2.4);
          u.arms[1].rotation.x = u.arms[0].rotation.x;
          if (rt > 1.8) { u.reaction = null; seat.avatar.position.y = 0; }
        } else if (u.reaction === 'lose') {
          u.head.rotation.x = Math.min(0.42, rt * 1.4) * (rt > 1.4 ? Math.max(0, 1 - (rt - 1.4)) : 1);
          if (rt > 2.4) { u.reaction = null; u.head.rotation.x = 0; }
        } else if (u.reaction === 'think') {
          u.head.rotation.z = Math.sin(rt * 2.2) * 0.12;
          u.head.rotation.x = 0.16;
          if (rt > 1.6) { u.reaction = null; u.head.rotation.x = 0; }
        } else if (u.reaction === 'surprise') {
          seat.avatar.rotation.x = Math.sin(Math.min(1, rt * 3) * Math.PI) * 0.1;
          if (rt > 0.9) u.reaction = null;
        }
      }
    });
    if (activeRing.visible) {
      var pulse = 1 + Math.sin(elapsed * 5) * 0.09;
      activeRing.scale.set(pulse, pulse, 1);
      activeRing.material.opacity = 0.65 + Math.sin(elapsed * 5) * 0.3;
    }
    if (dust) dust.rotation.y = elapsed * 0.012;
    if (confetti) {
      confetti.t += dt;
      var pos = confetti.points.geometry.attributes.position;
      for (var ci = 0; ci < confetti.velocities.length; ci++) {
        var v = confetti.velocities[ci];
        v.y -= 4.6 * dt;
        v.multiplyScalar(1 - dt * 0.55);
        pos.setXYZ(ci, pos.getX(ci) + v.x * dt, Math.max(TABLE_Y + 0.05, pos.getY(ci) + v.y * dt), pos.getZ(ci) + v.z * dt);
      }
      pos.needsUpdate = true;
      confetti.points.material.opacity = Math.max(0, 1 - Math.max(0, confetti.t - 1.7) / 0.9);
      if (confetti.t > 2.7) { scene.remove(confetti.points); confetti = null; }
    }
    // gentle camera breathing (keeps the scene alive, never fights UI)
    camera.position.x = Math.sin(elapsed * 0.16) * 0.07;
    camera.lookAt(0, 1.02, -0.55);
    renderer.render(scene, camera);
  }

  function seatScreenPos(slot) {
    var v = new THREE.Vector3();
    seats[slot].labelAnchor.getWorldPosition(v);
    v.project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      behind: v.z > 1
    };
  }

  root.VelvetScene = {
    init: init, resize: resize, setVenue: setVenue, setQuality: setQuality,
    setSeatAvatar: setSeatAvatar, setStackChips: setStackChips,
    setBetChips: setBetChips, collectBetsToPot: collectBetsToPot,
    setPotChips: setPotChips, awardPotTo: awardPotTo,
    moveButton: moveButton, setActiveSlot: setActiveSlot,
    dealHoleCards: dealHoleCards, showBoard: showBoard,
    revealSeatCards: revealSeatCards, muckSeatCards: muckSeatCards,
    highlightHeroCards: highlightHeroCards, shiftHeroCards: shiftHeroCards, clearCards: clearCards,
    reaction: reaction, burstConfetti: burstConfetti,
    seatScreenPos: seatScreenPos,
    setAnimSpeed: function (s) { animSpeed = s; },
    AVATAR_PRESETS: AVATAR_PRESETS,
    tableCenter: function () { return new THREE.Vector3(0, TABLE_Y + 0.5, 0); }
  };
})(typeof self !== 'undefined' ? self : this);
