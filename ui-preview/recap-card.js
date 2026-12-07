// Hype Recap — Neon Glass card renderer.
// Draws the 1080 x 1920 export exactly as it appears in the dashboard.
(function () {
  "use strict";

  const W = 1080;
  const H = 1920;
  const PAD = 86;

  const INK = "#f8f5ff";
  const MUTED = "rgba(248,245,255,.54)";
  const FAINT = "rgba(248,245,255,.34)";
  const TEAL = "#67e8f9";
  const VIOLET = "#c084fc";
  const ROSE = "#fb7185";
  const SOFT = "#e9d5ff";

  const SPACE = '"Space Grotesk", "Segoe UI", sans-serif';
  const DISPLAY = '"Bricolage Grotesque", "Segoe UI", sans-serif';

  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  const BOLT = new Path2D("M13 2 3 14h7l-1 8 10-12h-7l1-8Z");

  const ICONS = {
    gift: [
      "M20 12v10H4V12",
      "M2 7h20v5H2z",
      "M12 22V7",
      "M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z",
      "M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"
    ],
    follow: [
      "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",
      "M9 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
      "M19 8v6",
      "M22 11h-6"
    ],
    like: [
      "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"
    ],
    share: [
      "M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
      "M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
      "M18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
      "M8.6 13.5l6.8 4",
      "M15.4 6.5l-6.8 4"
    ]
  };

  let grainCanvas = null;

  function fontString(weight, size, family) {
    return weight + " " + size + "px " + family;
  }

  function roundRect(ctx, x, y, width, height, radius) {
    if (typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, radius);
      return;
    }
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function spacing(ctx, value) {
    if ("letterSpacing" in ctx) ctx.letterSpacing = value + "px";
  }

  function fitText(ctx, value, maxWidth) {
    const text = String(value);
    if (ctx.measureText(text).width <= maxWidth) return text;
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(trimmed + "…").width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return trimmed + "…";
  }

  function drawText(ctx, value, x, y, options) {
    const opts = options || {};
    ctx.save();
    ctx.font = fontString(opts.weight || 500, opts.size || 14, opts.family || SPACE);
    spacing(ctx, opts.spacing || 0);
    ctx.fillStyle = opts.color || MUTED;
    ctx.textAlign = opts.align || "left";
    ctx.textBaseline = opts.baseline || "alphabetic";
    const text = opts.maxWidth ? fitText(ctx, value, opts.maxWidth) : String(value);
    const width = ctx.measureText(text).width;
    ctx.fillText(text, x, y);
    ctx.restore();
    return width;
  }

  function fmtNumber(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    return n.toLocaleString("en-US");
  }

  function fmtDuration(ms) {
    const minutes = Math.max(0, Math.round((Number(ms) || 0) / 60000));
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours >= 24) return Math.floor(hours / 24) + "d " + (hours % 24) + "h";
    return hours ? hours + "h " + rest + "m" : rest + "m";
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function fmtClock(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours
      ? hours + ":" + pad2(minutes) + ":" + pad2(seconds)
      : pad2(minutes) + ":" + pad2(seconds);
  }

  function fmtDate(ms) {
    const date = new Date(Number(ms) || Date.now());
    return MONTHS[date.getMonth()] + " " + pad2(date.getDate()) + " · " + date.getFullYear();
  }

  const REEL_MS = 8600;

  function easeOut(value) {
    return 1 - Math.pow(1 - value, 3);
  }

  function phase(t, start, duration) {
    return Math.max(0, Math.min(1, (t - start) / duration));
  }

  function reveal(t, start, duration, distance) {
    const p = phase(t, start, duration);
    const eased = easeOut(p);
    return { alpha: p, dy: (1 - eased) * distance, progress: eased };
  }

  function sceneAt(t) {
    return {
      t: t,
      top: reveal(t, 0.5, 0.6, -10),
      heroLabel: reveal(t, 0.75, 0.55, 8),
      heroTag: reveal(t, 0.8, 0.55, 8),
      hero: reveal(t, 0.85, 0.9, 22),
      heroSub: reveal(t, 1.25, 0.55, 10),
      stats: function (index) { return reveal(t, 2.1 + index * 0.1, 0.6, 16); },
      momentsPanel: reveal(t, 2.75, 0.5, 14),
      momentRow: function (index) { return reveal(t, 2.85 + index * 0.09, 0.56, 16); },
      giftersPanel: reveal(t, 3.85, 0.5, 14),
      gifterRow: function (index) { return reveal(t, 3.95 + index * 0.09, 0.56, 16); },
      closing: reveal(t, 5.05, 0.68, 14),
      footer: reveal(t, 5.35, 0.56, 8)
    };
  }

  function apply(ctx, state, draw) {
    if (!state || state.alpha <= 0.001) return;
    ctx.save();
    ctx.globalAlpha *= state.alpha;
    ctx.translate(0, state.dy);
    draw();
    ctx.restore();
  }

  function getGrain() {
    if (grainCanvas) return grainCanvas;
    const canvas = document.createElement("canvas");
    canvas.width = 270;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(canvas.width, canvas.height);
    let seed = 1337;
    for (let index = 0; index < image.data.length; index += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const value = (seed >>> 24) & 0xff;
      image.data[index] = 255;
      image.data[index + 1] = 255;
      image.data[index + 2] = 255;
      image.data[index + 3] = value < 20 ? 16 : 0;
    }
    ctx.putImageData(image, 0, 0);
    grainCanvas = canvas;
    return grainCanvas;
  }

  function drawBackdrop(ctx) {
    ctx.fillStyle = "#070714";
    ctx.fillRect(0, 0, W, H);

    let glow = ctx.createRadialGradient(920, -40, 0, 920, -40, 860);
    glow.addColorStop(0, "rgba(167,139,250,.30)");
    glow.addColorStop(0.55, "rgba(167,139,250,.10)");
    glow.addColorStop(1, "rgba(167,139,250,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    glow = ctx.createRadialGradient(40, H + 20, 0, 40, H + 20, 900);
    glow.addColorStop(0, "rgba(34,211,238,.20)");
    glow.addColorStop(0.55, "rgba(34,211,238,.06)");
    glow.addColorStop(1, "rgba(34,211,238,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    glow = ctx.createRadialGradient(720, 1320, 0, 720, 1320, 560);
    glow.addColorStop(0, "rgba(251,113,133,.10)");
    glow.addColorStop(1, "rgba(251,113,133,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.globalAlpha = 0.55;
    ctx.drawImage(getGrain(), 0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  function drawGhost(ctx, scene) {
    apply(ctx, scene ? scene.top : null, function () {
      ctx.save();
      ctx.font = fontString(800, 240, DISPLAY);
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.strokeStyle = "rgba(255,255,255,.055)";
      ctx.lineWidth = 1.6;
      ctx.strokeText("RECAP", 1006, 300);
      ctx.restore();
    });
  }

  function drawMark(ctx) {
    const gradient = ctx.createLinearGradient(86, 86, 132, 132);
    gradient.addColorStop(0, "#5eead4");
    gradient.addColorStop(0.58, "#a78bfa");
    gradient.addColorStop(1, "#fb7185");
    ctx.save();
    roundRect(ctx, 86, 86, 46, 46, 13);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.translate(109, 109);
    ctx.scale(1.45, 1.45);
    ctx.translate(-12, -12);
    ctx.fillStyle = "#070714";
    ctx.fill(BOLT);
    ctx.restore();
  }

  function drawGlass(ctx, x, y, width, height, radius) {
    const fill = ctx.createLinearGradient(x, y, x, y + height);
    fill.addColorStop(0, "rgba(255,255,255,.062)");
    fill.addColorStop(1, "rgba(255,255,255,.022)");
    roundRect(ctx, x, y, width, height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.09)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + radius, y + 1);
    ctx.lineTo(x + width - radius, y + 1);
    ctx.strokeStyle = "rgba(255,255,255,.10)";
    ctx.stroke();
    ctx.restore();
  }

  function drawIcon(ctx, kind, cx, cy, size, color) {
    const paths = ICONS[kind] || ICONS.gift;
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    paths.forEach(function (path) {
      ctx.stroke(new Path2D(path));
    });
    ctx.restore();
  }

  function drawHeader(ctx, username, date, scene) {
    apply(ctx, scene ? scene.top : null, function () {
      drawMark(ctx);
      drawText(ctx, "HYPE", 146, 120, {
        size: 21,
        weight: 700,
        spacing: 3.2,
        color: INK
      });
      drawText(ctx, "AFTER HOURS / RECAP", 540, 114, {
        size: 11,
        weight: 600,
        spacing: 2.4,
        color: TEAL,
        align: "center"
      });
      drawText(ctx, date, 994, 113, {
        size: 12,
        weight: 500,
        spacing: 1.2,
        color: MUTED,
        align: "right"
      });
    });
  }

  function drawHero(ctx, payload, options, scene) {
    const session = payload.session;
    const hideTotals = !!options.hideTotals;
    const usePeak = hideTotals || !(session.coins > 0);
    const heroNumber = usePeak ? session.peakViewers : session.coins;
    const heroLabel = usePeak ? "PEAK VIEWERS" : "COINS TONIGHT";

    apply(ctx, scene ? scene.heroLabel : null, function () {
      drawText(ctx, heroLabel, PAD, 308, {
        size: 15,
        weight: 700,
        spacing: 3.4,
        color: TEAL
      });
    });

    apply(ctx, scene ? scene.heroTag : null, function () {
      ctx.save();
      roundRect(ctx, 896, 280, 98, 34, 17);
      ctx.strokeStyle = "rgba(255,255,255,.22)";
      ctx.lineWidth = 1;
      ctx.stroke();
      drawText(ctx, "FINAL", 945, 303, {
        size: 10,
        weight: 700,
        spacing: 1.5,
        color: SOFT,
        align: "center"
      });
      ctx.restore();
    });

    const finalValue = fmtNumber(heroNumber);
    const progress = scene ? scene.hero.progress : 1;
    const value = fmtNumber(Math.round(heroNumber * progress));
    let size = 252;
    ctx.save();
    ctx.font = fontString(700, size, DISPLAY);
    spacing(ctx, -8);
    const width = ctx.measureText(finalValue).width;
    if (width > 860) {
      size = Math.max(150, Math.floor(size * (860 / width)));
      ctx.font = fontString(700, size, DISPLAY);
    }
    ctx.restore();

    apply(ctx, scene ? scene.hero : null, function () {
      ctx.save();
      ctx.font = fontString(700, size, DISPLAY);
      spacing(ctx, -8);
      const gradient = ctx.createLinearGradient(PAD, 340, 1000, 630);
      gradient.addColorStop(0, "#5eead4");
      gradient.addColorStop(0.55, "#a78bfa");
      gradient.addColorStop(1, "#fb7185");
      ctx.fillStyle = gradient;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(value, PAD, 566);
      ctx.restore();
    });

    apply(ctx, scene ? scene.heroSub : null, function () {
      const handle = "@" + (payload.username || "yourhandle");
      const handleWidth = drawText(ctx, handle, PAD, 626, {
        size: 18,
        weight: 500,
        spacing: 0.4,
        color: MUTED
      });

      ctx.save();
      ctx.beginPath();
      ctx.arc(PAD + handleWidth + 15, 620, 3, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(248,245,255,.38)";
      ctx.fill();
      ctx.restore();

      drawText(ctx, fmtDuration(session.durationMs), PAD + handleWidth + 27, 626, {
        size: 18,
        weight: 500,
        spacing: 0.4,
        color: MUTED
      });
    });
  }

  function drawStats(ctx, session, scene) {
    const stats = [
      { label: "LIVE TIME", value: fmtDuration(session.durationMs) },
      { label: "PEAK VIEWERS", value: fmtNumber(session.peakViewers) },
      { label: "NEW FOLLOWERS", value: fmtNumber(session.followers) }
    ];
    const width = 292;
    const gap = 16;
    stats.forEach(function (stat, index) {
      const state = scene ? scene.stats(index) : null;
      let value = stat.value;
      if (index === 1) {
        value = fmtNumber(Math.round(session.peakViewers * (state ? state.progress : 1)));
      } else if (index === 2) {
        value = fmtNumber(Math.round(session.followers * (state ? state.progress : 1)));
      }
      apply(ctx, state, function () {
        const x = PAD + index * (width + gap);
        drawGlass(ctx, x, 700, width, 112, 18);
        drawText(ctx, stat.label, x + 22, 738, {
          size: 11,
          weight: 600,
          spacing: 2,
          color: MUTED
        });
        drawText(ctx, value, x + 22, 788, {
          size: 42,
          weight: 650,
          family: DISPLAY,
          spacing: -1,
          color: INK
        });
      });
    });
  }

  function drawMoments(ctx, session, hideNames, scene) {
    const x = PAD;
    const y = 872;
    const width = 908;
    const height = 300;
    const moments = Array.isArray(session.moments) ? session.moments.slice(0, 3) : [];
    const panel = scene ? scene.momentsPanel : null;

    apply(ctx, panel, function () {
      drawGlass(ctx, x, y, width, height, 24);

      drawText(ctx, "TOP MOMENTS", x + 24, y + 36, {
        size: 11,
        weight: 600,
        spacing: 2,
        color: MUTED
      });
      drawText(ctx, String(moments.length).padStart(2, "0"), x + width - 24, y + 36, {
        size: 10,
        weight: 600,
        spacing: 1.6,
        color: MUTED,
        align: "right"
      });

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + 24, y + 52);
      ctx.lineTo(x + width - 24, y + 52);
      ctx.strokeStyle = "rgba(255,255,255,.09)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    });

    if (!moments.length) {
      apply(ctx, panel, function () {
        drawIcon(ctx, "like", 540, 978, 30, VIOLET);
        drawText(ctx, "A QUIET ONE.", 540, 1046, {
          size: 34,
          weight: 650,
          family: DISPLAY,
          spacing: -1,
          color: INK,
          align: "center"
        });
        drawText(ctx, "No gifts tonight. Just good company.", 540, 1082, {
          size: 14,
          weight: 500,
          color: MUTED,
          align: "center"
        });
      });
      return;
    }

    moments.forEach(function (moment, index) {
      apply(ctx, scene ? scene.momentRow(index) : null, function () {
        const rowY = y + 52 + index * 82;
        drawText(ctx, fmtClock(moment.at), x + 24, rowY + 50, {
          size: 18,
          weight: 600,
          spacing: 0.6,
          color: TEAL
        });
        drawIcon(ctx, moment.kind, x + 130, rowY + 41, 26, VIOLET);
        drawText(ctx, moment.title, x + 176, rowY + 38, {
          size: 28,
          weight: 650,
          family: DISPLAY,
          spacing: -0.6,
          color: INK,
          maxWidth: 560
        });
        drawText(ctx, String(moment.sub || "").toUpperCase(), x + 176, rowY + 59, {
          size: 10.5,
          weight: 500,
          spacing: 1.8,
          color: "rgba(248,245,255,.45)"
        });
      });
    });
  }

  function drawGifters(ctx, session, options, scene) {
    const x = PAD;
    const y = 1228;
    const width = 908;
    const height = 300;
    const gifters = Array.isArray(session.topGifters) ? session.topGifters.slice(0, 3) : [];
    const panel = scene ? scene.giftersPanel : null;

    apply(ctx, panel, function () {
      drawGlass(ctx, x, y, width, height, 24);

      drawText(ctx, "TOP GIFTERS", x + 24, y + 36, {
        size: 11,
        weight: 600,
        spacing: 2,
        color: MUTED
      });
      drawText(ctx, "COINS", x + width - 24, y + 36, {
        size: 10,
        weight: 600,
        spacing: 1.6,
        color: MUTED,
        align: "right"
      });

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + 24, y + 52);
      ctx.lineTo(x + width - 24, y + 52);
      ctx.strokeStyle = "rgba(255,255,255,.09)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    });

    if (!gifters.length) {
      apply(ctx, panel, function () {
        drawIcon(ctx, "gift", 540, y + 150, 30, VIOLET);
        drawText(ctx, "NO GIFTERS YET", 540, y + 212, {
          size: 30,
          weight: 650,
          family: DISPLAY,
          spacing: -0.8,
          color: INK,
          align: "center"
        });
        drawText(ctx, "The next one is theirs.", 540, y + 246, {
          size: 14,
          weight: 500,
          color: MUTED,
          align: "center"
        });
      });
      return;
    }

    gifters.forEach(function (gifter, index) {
      apply(ctx, scene ? scene.gifterRow(index) : null, function () {
        const rowY = y + 52 + index * 82;
        drawText(ctx, pad2(index + 1), x + 24, rowY + 50, {
          size: 22,
          weight: 700,
          spacing: 0.4,
          color: INK
        });

        const cx = x + 118;
        const cy = rowY + 41;
        const avatar = ctx.createLinearGradient(cx - 24, cy - 24, cx + 24, cy + 24);
        avatar.addColorStop(0, "#5eead4");
        avatar.addColorStop(0.58, "#a78bfa");
        avatar.addColorStop(1, "#fb7185");
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.fillStyle = avatar;
        ctx.fill();
        ctx.restore();

        const visibleName = options.hideNames ? "Hidden" : (gifter.name || "viewer");
        const initial = options.hideNames ? "?" : (Array.from(visibleName.trim())[0] || "?").toUpperCase();
        drawText(ctx, initial, cx, cy + 6, {
          size: 17,
          weight: 700,
          color: "#070714",
          align: "center"
        });

        drawText(ctx, visibleName, x + 158, rowY + 50, {
          size: 28,
          weight: 650,
          family: DISPLAY,
          spacing: -0.6,
          color: INK,
          maxWidth: 430
        });

        const amount = options.hideTotals ? "—" : fmtNumber(gifter.coins);
        drawText(ctx, amount, x + width - 24, rowY + 50, {
          size: 28,
          weight: 600,
          spacing: -0.4,
          color: INK,
          align: "right"
        });
      });
    });
  }

  function drawClosing(ctx, payload, scene) {
    apply(ctx, scene ? scene.closing : null, function () {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(PAD, 1638);
      ctx.lineTo(W - PAD, 1638);
      ctx.strokeStyle = "rgba(255,255,255,.12)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      drawText(ctx, "BEFORE YOU GO", PAD, 1684, {
        size: 11,
        weight: 700,
        spacing: 2.2,
        color: TEAL
      });
      drawText(ctx, "THANKS FOR WATCHING.", PAD, 1734, {
        size: 44,
        weight: 650,
        family: DISPLAY,
        spacing: -1.4,
        color: INK
      });
      const handle = payload.username || "yourhandle";
      drawText(ctx, "Follow @" + handle + " for the next live.", PAD, 1778, {
        size: 14,
        weight: 500,
        spacing: 0.2,
        color: MUTED
      });
    });
  }

  function drawFooter(ctx, payload, date, scene) {
    apply(ctx, scene ? scene.footer : null, function () {
      const handle = "@" + (payload.username || "yourhandle");
      drawText(ctx, handle.toUpperCase(), PAD, 1852, {
        size: 10,
        weight: 600,
        spacing: 1.8,
        color: FAINT
      });
      drawText(ctx, date, 540, 1852, {
        size: 10,
        weight: 600,
        spacing: 1.8,
        color: FAINT,
        align: "center"
      });
      drawText(ctx, "HYPE", W - PAD, 1852, {
        size: 10,
        weight: 700,
        spacing: 2.4,
        color: TEAL,
        align: "right"
      });
    });
  }

  function renderFrame(canvas, payload, options, elapsed) {
    const opts = options || {};
    const ctx = canvas.getContext("2d");
    const data = payload || {};
    const session = data.session || {};
    const date = fmtDate(session.startedAt || Date.now());
    const t = Math.max(0, Math.min(REEL_MS, Number(elapsed) || 0)) / 1000;
    const scene = sceneAt(t);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawBackdrop(ctx);
    drawGhost(ctx, scene);
    drawHeader(ctx, data.username, date, scene);
    drawHero(ctx, data, opts, scene);
    drawStats(ctx, session, scene);
    drawMoments(ctx, session, opts.hideNames, scene);
    drawGifters(ctx, session, opts, scene);
    drawClosing(ctx, data, scene);
    drawFooter(ctx, data, date, scene);
  }

  function render(canvas, payload, options) {
    renderFrame(canvas, payload, options, REEL_MS);
  }

  async function recordReelMp4(canvas, payload, options, onProgress) {
    if (typeof VideoEncoder === "undefined" || !window.Mp4Muxer) {
      throw new Error("WebCodecs is not available");
    }
    const candidates = ["avc1.42002A", "avc1.4D402A", "avc1.64002A"];
    let config = null;
    for (const codec of candidates) {
      const candidate = {
        codec: codec,
        width: W,
        height: H,
        bitrate: 8000000,
        framerate: 30
      };
      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (support && support.supported) {
          config = support.config || candidate;
          break;
        }
      } catch (error) {
        // Try the next profile.
      }
    }
    if (!config) throw new Error("H.264 encoding is not supported");

    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target: target,
      video: { codec: "avc", width: W, height: H },
      fastStart: "in-memory"
    });
    let failure = null;
    const encoder = new VideoEncoder({
      output: function (chunk, meta) {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (error) {
          failure = failure || error;
        }
      },
      error: function (error) {
        failure = failure || error;
      }
    });
    encoder.configure(config);

    const frameDuration = 1000000 / 30;
    const frames = Math.ceil((REEL_MS / 1000) * 30) + 12;
    try {
    for (let index = 0; index < frames; index += 1) {
      if (failure) throw failure;
      const elapsed = Math.min(REEL_MS, (index / 30) * 1000);
      renderFrame(canvas, payload, options, elapsed);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(index * frameDuration),
        duration: Math.round(frameDuration)
      });
      encoder.encode(frame, { keyFrame: index % 60 === 0 });
      frame.close();

      if (index % 3 === 0) {
        if (onProgress) onProgress(Math.min(1, index / (frames - 1)));
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      while (encoder.encodeQueueSize > 8) {
        await new Promise(function (resolve) { setTimeout(resolve, 4); });
      }
    }
    await encoder.flush();
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
    if (failure) throw failure;
    muxer.finalize();
    return {
      blob: new Blob([target.buffer], { type: "video/mp4" }),
      mime: "video/mp4"
    };
  }

  async function recordReel(canvas, payload, options, onProgress) {
    if (typeof VideoEncoder !== "undefined" && window.Mp4Muxer) {
      try {
        return await recordReelMp4(canvas, payload, options, onProgress);
      } catch (error) {
        console.warn("[recap] WebCodecs reel failed, falling back to MediaRecorder", error);
      }
    }
    if (!canvas.captureStream || typeof MediaRecorder === "undefined") {
      throw new Error("Video recording is not available in this browser");
    }
    const types = [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm"
    ];
    const mime = types.find(function (type) {
      return MediaRecorder.isTypeSupported(type);
    });
    if (!mime) throw new Error("No supported video encoder");

    renderFrame(canvas, payload, options, 0);
    let stream = canvas.captureStream(0);
    let track = stream.getVideoTracks()[0];
    if (!track) {
      stream = canvas.captureStream(30);
      track = stream.getVideoTracks()[0];
    }
    const recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 8000000
    });
    const chunks = [];
    const finished = new Promise(function (resolve, reject) {
      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      recorder.onstop = function () { resolve(); };
      recorder.onerror = function (event) {
        reject(event.error || new Error("Recording failed"));
      };
    });

    recorder.start();
    const started = performance.now();
    const frameInterval = 1000 / 30;
    let lastFrame = -Infinity;
    let holdUntil = 0;
    const requestFrame = function () {
      if (!track || typeof track.requestFrame !== "function") return;
      try { track.requestFrame(); } catch (error) { /* track already closed */ }
    };

    await new Promise(function (resolve) {
      function frame(now) {
        const elapsed = Math.min(REEL_MS, now - started);
        if (elapsed >= REEL_MS) {
          if (!holdUntil) holdUntil = now + 400;
          renderFrame(canvas, payload, options, REEL_MS);
          requestFrame();
          if (now < holdUntil) {
            requestAnimationFrame(frame);
          } else {
            resolve();
          }
          return;
        }
        if (now - lastFrame >= frameInterval) {
          lastFrame = now;
          renderFrame(canvas, payload, options, elapsed);
          requestFrame();
          if (onProgress) onProgress(elapsed / REEL_MS);
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    recorder.stop();
    await finished;
    stream.getTracks().forEach(function (track) { track.stop(); });

    const type = mime.split(";")[0];
    return { blob: new Blob(chunks, { type: type }), mime: type };
  }

  function toBlob(canvas) {
    return new Promise(function (resolve) {
      canvas.toBlob(resolve, "image/png");
    });
  }

  function fontsReady() {
    if (!document.fonts) return Promise.resolve();
    return Promise.allSettled([
      document.fonts.load('650 42px "Bricolage Grotesque"'),
      document.fonts.load('700 252px "Bricolage Grotesque"'),
      document.fonts.load('500 18px "Space Grotesk"'),
      document.fonts.load('700 11px "Space Grotesk"')
    ]);
  }

  function sample(username) {
    const now = Date.now();
    const duration = (2 * 3600 + 43 * 60) * 1000;
    return {
      available: true,
      enabled: true,
      sample: true,
      live: false,
      username: username || "yourhandle",
      session: {
        startedAt: now - duration,
        endedAt: now,
        durationMs: duration,
        peakViewers: 486,
        coins: 12480,
        likes: 5000,
        followers: 92,
        shares: 12,
        comments: 240,
        joins: 80,
        gifts: 340,
        topGifters: [
          { name: "Kofi", coins: 4010 },
          { name: "milo", coins: 2150 },
          { name: "zoe", coins: 1870 }
        ],
        topGifts: [{ name: "Rose", count: 100, coins: 1000 }],
        moments: [
          { at: 18000, kind: "gift", title: "Rose ×100", sub: "from Kofi" },
          { at: 62000, kind: "follow", title: "+50 followers", sub: "this stream" },
          { at: 147000, kind: "like", title: "5,000 likes", sub: "milestone" }
        ]
      }
    };
  }

  window.HypeRecap = {
    render: render,
    renderFrame: renderFrame,
    recordReel: recordReel,
    toBlob: toBlob,
    fontsReady: fontsReady,
    sample: sample,
    formatNumber: fmtNumber,
    formatDuration: fmtDuration,
    reelMs: REEL_MS,
    width: W,
    height: H
  };
})();
