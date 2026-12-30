export const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec2 grid; // 0..1 across one page, x = 0 at the spine
uniform float side, turning, mirror, pageHeight, radius, bow, center;
uniform vec2 origin, direction, scale;
out vec2 uv, pagePoint;
out float angle, pastRoll;

const float PI = 3.14159265;

void main() {
	vec2 p = grid * vec2(mirror, pageHeight);
	float z = 0.0, lift = 0.0;
	angle = 0.0;
	pastRoll = -9.0;
	if (turning > 0.5) {
		float s = dot(p - origin, direction); // distance past the fold line
		if (s > 0.0) {
			float r = max(radius, 1e-4);
			float rollAngle = PI - bow, rollLength = r * rollAngle, x;
			if (s < rollLength) {
				angle = s / r;
				x = r * sin(angle);
				z = r * (1.0 - cos(angle));
			} else {
				angle = rollAngle + min(s - rollLength, 1.0) * bow;
				x = r * sin(rollAngle) + (sin(angle) - sin(rollAngle)) / bow
					- max(s - rollLength - 1.0, 0.0);
				z = r * (1.0 - cos(rollAngle)) + (cos(rollAngle) - cos(angle)) / bow;
			}
			p += direction * (x - s);
			pastRoll = s - rollLength;
		}
		lift = z + 0.002 + max(s, 0.0) * 0.01; // later paper is drawn on top
	}
	pagePoint = p;
	uv = grid;
	gl_Position = vec4((p.x * side - center) * scale.x,
		(pageHeight * 0.5 - p.y) * scale.y, -lift, 1.0 - z * 0.08);
}`

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D frontPage, backPage;
uniform float side, turning, mirror, pageHeight, radius, shadow, flapEnd, blankBack;
uniform vec2 origin, direction;
in vec2 uv, pagePoint;
in float angle, pastRoll;
out vec4 color;

const vec3 PAPER = vec3(0.94, 0.92, 0.88);

float insidePage(vec2 p, float soft) {
	float outside = max(max(-p.x, p.x - 1.0), max(-p.y, p.y - pageHeight));
	return 1.0 - smoothstep(-soft, soft, outside);
}

// Shadow that follows the outline of the folded-over flap
float flapShadow() {
	vec2 p = pagePoint - vec2(0.35, 0.5) * radius;
	float q = dot(p - origin, direction);
	if (q >= 0.0) return 0.0;
	return insidePage(p + direction * (flapEnd - 2.0 * q), 0.01 + radius * 0.5)
		* smoothstep(0.0, 0.05, -q);
}

void main() {
	bool back = turning > 0.5 && angle > 1.5708;
	vec3 front = texture(frontPage, vec2(side * mirror > 0.0 ? uv.x : 1.0 - uv.x, uv.y)).rgb;
	vec3 rear = texture(backPage, vec2(side < 0.0 ? uv.x : 1.0 - uv.x, uv.y)).rgb;

	vec3 base = front;
	if (back) {
		base = blankBack > 0.5
			? mix(PAPER, front, 0.08) // single page: blank paper, faint show-through
			: mix(rear, PAPER, 0.05) * mix(1.0, dot(front, vec3(0.333)), 0.09);
	}

	float light = 1.0 - 0.22 * exp(-uv.x * 16.0); // gutter
	float shine = 0.0;
	if (turning > 0.5) {
		light *= 1.0 - shadow * 0.45 * pow(max(sin(angle), 0.0), 1.5);
		light *= 1.0 - shadow * 0.18 * exp(-abs(pastRoll) / 0.12);
		shine = shadow * 0.16 * pow(max(cos(angle - (back ? 2.35 : 0.6)), 0.0), 24.0);
		if (angle <= 0.0) light *= 1.0 - shadow * 0.35 * flapShadow();
	} else {
		float q = dot(pagePoint - origin, direction);
		float rollShadow = q > 0.0
			? (1.0 - smoothstep(radius * 0.6, radius + 0.2, q))
				* insidePage(pagePoint - direction * q, 0.06)
				* smoothstep(0.0, 0.03, pagePoint.x) // never bleeds past the spine
			: 0.0;
		light *= 1.0 - shadow * max(0.35 * flapShadow(), 0.5 * rollShadow);
	}
	color = vec4(base * light + shine, 1.0);
}`
