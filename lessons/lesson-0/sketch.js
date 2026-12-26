// Демо Урок 0. Круг, который следует за мышью.
// Это обычный код из примеров p5.js, ничего лишнего.

function setup() {
  createCanvas(800, 500);
  noStroke();
}

function draw() {
  background(12, 14, 22);
  fill(255, 120, 60);
  circle(mouseX, mouseY, 80);
}
