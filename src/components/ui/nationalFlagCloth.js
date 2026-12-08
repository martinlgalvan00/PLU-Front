import {
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three'

/**
 * La bandera del Nacional, una sola vez: tela, mástil, composición y shaders.
 *
 * La usan la escena en vivo (nationalFlagScene.js) y el render de los cuadros
 * quietos (scripts/national-flag/scene.js). Antes cada una tenía su copia y se
 * desincronizaban: el cuadro quieto dejaba de ser el primer frame de la escena
 * y la tela saltaba al aparecer. Si se cambia algo acá, regenerar los cuadros:
 * `node scripts/national-flag/render-national-flag.mjs --poster-only`.
 *
 * - Seda pesada izada en un mástil fino de metal satinado. El asta está fija
 *   (la tela entra en la vaina) y las ondas viajan hacia el extremo libre, que
 *   es lo que más se mueve: los bordes ondulan y la punta aletea.
 * - Los pliegues hondos se oscurecen hacia el azul de la noche, no hacia el
 *   gris; el brillo satinado sigue las crestas; un dobladillo apenas visible
 *   termina los bordes.
 * - Todas las ondas del ciclo son periódicas en LOOP segundos (frecuencias
 *   enteras de t): el cuadro quieto es el segundo STILL_SECOND y el video, si
 *   se vuelve a generar, empalma sin salto.
 */

// Proporción del SVG oficial (800 × 500).
export const FLAG_W = 1.6
export const FLAG_H = 1.0
export const LOOP = 8
// Segundo del ciclo con el que se renderiza el cuadro quieto.
export const STILL_SECOND = 2.7

// Mástil, en las mismas unidades que la tela (alto de la bandera = 1).
const POLE_RADIUS = 0.016
const POLE_TOP = FLAG_H / 2 + 0.08
const POLE_LENGTH = 4.2
const FINIAL_RADIUS = 0.034

export const COMPOSITION = {
  // Apaisado: la bandera a la derecha, entera, con el mástil a su izquierda
  // y aire a la derecha del extremo libre.
  landscape: {
    fov: 28,
    camera: [0, -0.25, 3.3],
    target: [0.2, 0.05, 0],
    flag: { position: [0.97, 0.04, 0], rotation: [0.1, -0.32, 0.04], scale: 0.76 },
    spot: [1.06, 0.12],
    spotRadius: 1.05,
  },
  // Vertical: la bandera arriba, centrada en el ancho visible (el escenario
  // 9:16 se recorta a los costados en un teléfono).
  portrait: {
    fov: 30,
    camera: [0, 0, 3.6],
    target: [0, 0.35, 0],
    flag: { position: [-0.04, 1.07, 0], rotation: [0.12, -0.34, 0.06], scale: 0.44 },
    spot: [0.02, 1.11],
    spotRadius: 0.85,
  },
}

const SHARED_GLSL = /* glsl */ `
  uniform vec3 uKey;
  uniform vec2 uSpot;
  uniform float uSpotRadius;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  // Luz de escenario: todo sale de la oscuridad hacia el centro de la bandera.
  float stage(vec3 world) {
    float spot = 1.0 - smoothstep(0.0, uSpotRadius, distance(world.xy, uSpot));
    return mix(0.05, 1.0, pow(spot, 1.25));
  }
`

const clothVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uLoop;
  uniform float uGust;
  uniform float uBreeze;
  uniform float uRipple;
  uniform float uPhase;
  uniform vec2 uSize;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  const float TAU = 6.28318530718;

  // x: 0 en el asta, 1 en el extremo libre.
  vec3 cloth(vec2 uv) {
    float x = uv.x;
    float y = uv.y;
    float t = uTime / uLoop;
    // La vaina sujeta la tela al mástil: ahí no hay movimiento.
    float pin = smoothstep(0.0, 0.14, x);
    float amp = (0.03 + 0.3 * pow(x, 1.1)) * pin * (1.0 + uGust + uBreeze);
    float w = 0.60 * sin(TAU * (1.55 * x - 2.0 * t) + 0.9 * y)
            + 0.30 * sin(TAU * (3.1 * x + 0.45 * y - 3.0 * t) + 1.1)
            + 0.20 * sin(TAU * (0.7 * x - 1.1 * y - 1.0 * t) + 2.3)
            // Aleteo: onda corta que solo vive cerca del extremo libre.
            + 0.16 * x * x * x * sin(TAU * (5.0 * x - 0.4 * y - 4.0 * t) + 0.8);
    // Brisa de la escena en vivo: nace en 0, no altera el cuadro quieto.
    w += uRipple * (0.14 * sin(TAU * (2.35 * x + 0.35 * y) - uPhase)
                  + 0.08 * x * x * sin(TAU * (6.4 * x - 0.5 * y) - 3.0 * uPhase + 0.7));
    float z = amp * w;
    // Los bordes de arriba y abajo ondulan desfasados y la punta cae apenas.
    float sway = sin(TAU * (1.3 * x - 2.0 * t) + 0.6 + 1.4 * y);
    float dy = pin * (-0.07 * pow(x, 1.5) + 0.05 * pow(x, 1.3) * sway);
    // Al plegarse, la tela se acorta; más donde el pliegue es hondo, así el
    // extremo libre nunca queda como una vertical recta.
    float fold = 0.5 + 0.5 * sin(TAU * (1.1 * y - 2.0 * t) + 1.7 + 2.2 * x);
    float dx = -0.24 * x * amp * w * w - 0.07 * x * x * pin * fold;
    return vec3((x - 0.5) * uSize.x + dx, (y - 0.5) * uSize.y + dy, z);
  }

  void main() {
    vUv = uv;
    float e = 0.0025;
    vec3 p = cloth(uv);
    vec3 px = cloth(uv + vec2(e, 0.0));
    vec3 py = cloth(uv + vec2(0.0, e));
    vec3 n = normalize(cross(px - p, py - p));
    vNormal = normalize(mat3(modelMatrix) * n);
    vec4 world = modelMatrix * vec4(p, 1.0);
    vWorld = world.xyz;
    vDepth = p.z;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const clothFragmentShader = /* glsl */ `
  ${SHARED_GLSL}
  uniform sampler2D uMap;
  uniform vec3 uFill;
  uniform float uSun;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  void main() {
    vec3 texel = texture2D(uMap, vUv).rgb;
    vec3 base = pow(texel, vec3(2.2));
    // Sol de Mayo: el amarillo del SVG (no el contorno marrón ni el celeste).
    float gold = smoothstep(0.3, 0.55, texel.r - texel.b) * smoothstep(0.45, 0.62, texel.g);

    // Trama del tejido: apenas modula la luz y se desvanece con la distancia
    // (fwidth) para no generar muaré.
    vec2 weaveUv = vUv * vec2(760.0, 475.0);
    float aa = 1.0 - smoothstep(0.28, 0.8, fwidth(weaveUv.x));
    float weave = sin(weaveUv.x * 6.2831853) * sin(weaveUv.y * 6.2831853);
    base *= 1.0 + weave * 0.04 * aa;

    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 l = normalize(uKey);

    // Seda: difusa envolvente, un brillo satinado angosto sobre las crestas y
    // otro amplio y tenue, más el borde que se ilumina de costado.
    float wrap = max((dot(n, l) + 0.12) / 1.12, 0.0);
    vec3 h = normalize(l + v);
    float nh = max(dot(n, h), 0.0);
    float satin = pow(nh, 36.0) * 0.3 + pow(nh, 8.0) * 0.05;
    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float fill = max(dot(n, normalize(uFill)), 0.0);

    vec3 color = base * (0.02 + 1.22 * wrap)
               + vec3(1.0, 0.98, 0.95) * satin
               + base * fill * 0.12
               // Contraluz fría: recorta la silueta contra el negro de la portada.
               + vec3(0.46, 0.75, 0.92) * fresnel * 0.16;

    // Sol bordado en hilo de oro: más oscuro en la sombra y un destello cálido
    // y angosto que corre sobre los rayos cuando pasa un pliegue.
    vec3 thread = base * (0.42 + 1.05 * wrap)
                + vec3(1.0, 0.82, 0.45) * (pow(nh, 14.0) * 1.3 + pow(nh, 4.0) * 0.22)
                + vec3(1.0, 0.86, 0.55) * fresnel * 0.3;
    color = mix(color, thread, gold * 0.9);

    // Los pliegues hondos van hacia el azul de la noche, no hacia el gris.
    color *= mix(vec3(0.14, 0.19, 0.31), vec3(1.0), smoothstep(-0.24, 0.07, vDepth));

    // Dobladillo en los bordes y la vaina del lado del mástil: tela doble,
    // apenas más oscura. En unidades de la bandera (x vale 1.6 veces y).
    float edge = min(min(vUv.x, 1.0 - vUv.x) * 1.6, min(vUv.y, 1.0 - vUv.y));
    color *= mix(0.8, 1.0, smoothstep(0.003, 0.012, edge));
    color *= mix(0.88, 1.0, smoothstep(0.034, 0.042, vUv.x * 1.6));

    color *= stage(vWorld);

    // Sol de Mayo encendido por los graves del himno: un núcleo cálido y sus
    // 32 rayos, sobre la tela (se pliega con ella). En 0 no suma nada.
    if (uSun > 0.001) {
      vec2 sunUv = (vUv - 0.5) * vec2(1.6, 1.0);
      float d = length(sunUv);
      float core = exp(-pow(d / 0.1, 2.0));
      float rays = pow(0.5 + 0.5 * cos(32.0 * atan(sunUv.y, sunUv.x)), 6.0)
                 * smoothstep(0.2, 0.1, d) * smoothstep(0.06, 0.1, d);
      color += vec3(1.0, 0.74, 0.32) * (core * 0.5 + rays * 0.32) * uSun;
    }
    gl_FragColor = vec4(pow(aces(color * 1.15), vec3(1.0 / 2.2)), 1.0);
  }
`

const poleVertexShader = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vHeight;

  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    // Alto en el mundo: el mástil se desvanece por debajo de uFloor.
    vHeight = world.y;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const poleFragmentShader = /* glsl */ `
  ${SHARED_GLSL}
  uniform float uFloor;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vHeight;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 l = normalize(uKey);
    vec3 h = normalize(l + v);
    // Metal satinado oscuro: una línea de luz fría a lo largo y un borde tenue.
    float diffuse = max(dot(n, l), 0.0);
    float spec = pow(max(dot(n, h), 0.0), 48.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);
    vec3 color = vec3(0.1, 0.12, 0.15) * (0.35 + 0.9 * diffuse)
               + vec3(0.82, 0.88, 0.95) * spec * 0.9
               + vec3(0.46, 0.75, 0.92) * rim * 0.1;
    // Más luz que la tela fuera del centro: el mástil enmarca, no desaparece.
    color *= mix(0.35, 1.0, stage(vWorld));
    // Hacia abajo el mástil se pierde en la oscuridad de la portada.
    float alpha = smoothstep(uFloor, uFloor + 1.1, vHeight);
    gl_FragColor = vec4(pow(aces(color * 1.15), vec3(1.0 / 2.2)), alpha);
  }
`

export const SEGMENTS = {
  high: [200, 125],
  mid: [130, 82],
  low: [90, 56],
}

/**
 * Arma la bandera con su mástil. El grupo se ubica con la composición; la
 * escena lo inclina con el puntero y el scroll.
 * @param {{ texture: import('three').Texture, layout: 'landscape'|'portrait', segments?: [number, number] }} options
 */
export function createFlagRig({ texture, layout, segments = SEGMENTS.high }) {
  const composition = COMPOSITION[layout] ?? COMPOSITION.landscape
  const spot = {
    uKey: { value: new Vector3(-1.0, 0.4, 0.3) },
    uSpot: { value: new Vector2(...composition.spot) },
    uSpotRadius: { value: composition.spotRadius },
  }
  const uniforms = {
    ...spot,
    uTime: { value: STILL_SECOND },
    uLoop: { value: LOOP },
    uGust: { value: 0 },
    uBreeze: { value: 0 },
    uRipple: { value: 0 },
    uPhase: { value: 0 },
    uSun: { value: 0 },
    uSize: { value: new Vector2(FLAG_W, FLAG_H) },
    uMap: { value: texture },
    uFill: { value: new Vector3(0.8, -0.3, 0.6) },
  }

  const group = new Group()
  group.position.set(...composition.flag.position)
  group.rotation.set(...composition.flag.rotation)
  group.scale.setScalar(composition.flag.scale)

  const clothMaterial = new ShaderMaterial({
    uniforms,
    vertexShader: clothVertexShader,
    fragmentShader: clothFragmentShader,
    side: DoubleSide,
  })
  const cloth = new Mesh(new PlaneGeometry(1, 1, ...segments), clothMaterial)
  group.add(cloth)

  // El mástil vive en las coordenadas de la tela: se inclina con ella. Su
  // `uFloor` (alto del mundo donde termina de perderse) sale de la composición.
  const poleMaterial = new ShaderMaterial({
    uniforms: { ...spot, uFloor: { value: composition.flag.position[1] - 1.6 * composition.flag.scale } },
    vertexShader: poleVertexShader,
    fragmentShader: poleFragmentShader,
    transparent: true,
  })
  const poleX = -FLAG_W / 2 - POLE_RADIUS * 0.5
  const pole = new Mesh(new CylinderGeometry(POLE_RADIUS, POLE_RADIUS, POLE_LENGTH, 24, 1, true), poleMaterial)
  pole.position.set(poleX, POLE_TOP - POLE_LENGTH / 2, 0)
  const finial = new Mesh(new SphereGeometry(FINIAL_RADIUS, 24, 16), poleMaterial)
  finial.position.set(poleX, POLE_TOP + FINIAL_RADIUS * 0.6, 0)
  group.add(pole, finial)

  /** Cambia la malla de la tela (más o menos pliegues) sin rehacer nada más. */
  function setSegments(next) {
    const previous = cloth.geometry
    cloth.geometry = new PlaneGeometry(1, 1, ...next)
    previous.dispose()
  }

  function dispose() {
    cloth.geometry.dispose()
    pole.geometry.dispose()
    finial.geometry.dispose()
    clothMaterial.dispose()
    poleMaterial.dispose()
  }

  return { group, uniforms, composition, setSegments, dispose }
}
