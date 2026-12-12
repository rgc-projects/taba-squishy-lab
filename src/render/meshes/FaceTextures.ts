import * as T from 'three';

function faceCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  const oval = (x: number, y: number, w: number, h: number, fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    c.beginPath();
    c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    c.fill();
  };
  return { canvas, c, oval };
}

function asTexture(canvas: HTMLCanvasElement) {
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function createDefaultBearFaceTexture() {
  const { canvas, c, oval } = faceCanvas();
  for (const sign of [-1, 1]) {
    const x = 512 + sign * 188, blush = 512 + sign * 269;
    const g = c.createRadialGradient(blush, 557, 6, blush, 557, 95);
    g.addColorStop(0, '#ff827cbd');
    g.addColorStop(1, '#ff9f9700');
    oval(blush, 557, 96, 64, g);
    oval(x, 446, 39, 49, '#3c2022');
    oval(x, 465, 26, 18, '#6f3b2e');
    oval(x - 11, 426, 13, 15, '#ffffff');
    oval(x + 14, 452, 7, 7, '#ffefda');
    c.strokeStyle = '#632f25';
    c.lineWidth = 14;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(512, 519);
    c.bezierCurveTo(512, 570, 512 + sign * 67, 574, 512 + sign * 73, 531);
    c.stroke();
  }
  oval(512, 501, 37, 25, '#87401f');
  oval(501, 493, 12, 6, '#ffd6b6');
  return asTexture(canvas);
}

export function createDefaultBunnyFaceTexture() {
  const { canvas, c, oval } = faceCanvas();
  for (const sign of [-1, 1]) {
    const x = 512 + sign * 172;
    c.save();
    c.translate(512 + sign * 264, 590);
    c.scale(1, .58);
    const blush = c.createRadialGradient(0, 0, 12, 0, 0, 105);
    blush.addColorStop(0, '#ff689dd9');
    blush.addColorStop(.52, '#ff84a9a6');
    blush.addColorStop(1, '#ffb3bf00');
    oval(0, 0, 106, 106, blush);
    c.restore();

    const iris = c.createRadialGradient(x, 544, 3, x, 535, 76);
    iris.addColorStop(0, '#b46687');
    iris.addColorStop(.56, '#512c50');
    iris.addColorStop(1, '#27162d');
    // The steep cheek and camera pitch stretch the ovals vertically in projection.
    oval(x, 493, 56, 58, '#301b34');
    oval(x, 493, 50, 51, iris);
    oval(x - 15, 468, 17, 16, '#ffffff');
    oval(x + 19, 506, 9, 9, '#fffbf2');

    c.strokeStyle = '#5f344b';
    c.lineWidth = 13;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(512, 565);
    c.bezierCurveTo(512, 618, 512 + sign * 61, 614, 512 + sign * 67, 578);
    c.stroke();
  }

  // Soft triangular nose with a glossy top edge.
  c.beginPath();
  c.moveTo(486, 553);
  c.bezierCurveTo(476, 533, 548, 533, 538, 553);
  c.quadraticCurveTo(512, 595, 486, 553);
  c.fillStyle = '#ff93ad';
  c.fill();
  c.lineWidth = 5;
  c.strokeStyle = '#d55d83';
  c.stroke();
  oval(503, 549, 8, 4, '#ffedee');
  return asTexture(canvas);
}
