<p align="center"><a href="https://son-ia.online/"><img src="icons/sonia-logo.png" alt="son-ia.online" height="70"></a></p>

# Traductor de voz en directo · son-ia.online

**Habla con quien quieras, en tu idioma.** Extensión de Chrome gratuita de
[son-ia.online](https://son-ia.online/), desarrollos con IA de voz.

<p align="center"><img src="docs/popup.png" alt="Panel de la extensión" width="340"></p>

Traducción de **voz a voz en tiempo real** en videollamadas, en los dos sentidos, con
**Gemini 4 Live Translate** (`gemini-4-live-translate`).

- **Lo que dicen ellos** (p. ej. en inglés) → lo oyes **en español** con una voz natural, y su voz
  original queda de fondo a bajo volumen.
- **Lo que dices tú** en español → ellos oyen **tu voz traducida al inglés**. La extensión sustituye
  tu micrófono en la web de la llamada por la voz de la IA.
- Subtítulos en pantalla (original + traducción) que puedes mover u ocultar.

Gratis y de código abierto. No hay servidor intermedio: el audio va directo de tu navegador a la API de Google
con tu propia API key.

## Instalación

1. Consigue una API key en [Google AI Studio](https://aistudio.google.com/apikey).
2. Descarga este repositorio (`Code → Download ZIP` y descomprime, o `git clone`).
3. En Chrome abre `chrome://extensions`, activa **Modo de desarrollador** y pulsa
   **Cargar descomprimida**. Elige la carpeta del repositorio.
4. Fija el icono de la extensión en la barra, ábrelo, despliega **Ajustes** y pega tu API key.

## Uso

1. Abre la videollamada (Google Meet, Zoom web, Teams web, Whereby, Jitsi, Slack huddles, Discord).
   Si ya la tenías abierta antes de instalar la extensión, **recarga la pestaña**.
2. Abre la extensión y elige:
   - **Idiomas**: tú hablas / ellos hablan.
   - **Yo soy**: hombre, mujer u otro → define la voz con la que ellos te oyen.
   - **Al otro lado**: añade uno o varios participantes con su género (y su nombre si quieres:
     así la IA no traduce los nombres).
3. Pulsa **Activar en esta pestaña**. Para parar, vuelve a pulsarlo.

**Usa auriculares.** Si la traducción sale por los altavoces, el micro la capta y se vuelve a traducir.

## Voces y varios participantes

| Modo | Qué hace |
| --- | --- |
| **Voz natural según el género** | Usa una voz predefinida de Gemini: hombre (`Charon`), mujer (`Kore`) o unisex (`Achernar`). Puedes cambiarlas en Ajustes; **Cargar voces de Google** trae el catálogo completo para elegir otra. |
| **Réplica de voz** | Gemini imita el tono, ritmo y timbre de cada persona que habla. Con varios participantes es lo más natural: cada uno suena «como él o ella» pero en tu idioma. |

Con **varios participantes**, la API no permite cambiar de voz predefinida a mitad de la conversación
ni separa a los hablantes. Así que:

- Si todos son del mismo género → se usa la voz de ese género.
- Si hay géneros mezclados → por defecto se usa la **réplica de voz** (cada persona conserva su voz);
  si lo prefieres, puedes elegir que todos suenen con la voz **unisex**.

## Volumen

- **Voz original de ellos mientras traduce**: al 15 % por defecto. Puedes bajarla solo mientras habla la IA.
- **Mi voz original que oyen ellos**: 0 % por defecto (solo oyen la traducción). Súbelo si quieres
  que también te oigan de fondo.
- Si silencias el micro en la llamada, tampoco se envía tu voz a traducir.

## Cómo funciona

```
Pestaña de la llamada ──tabCapture──▶ offscreen.js ──WebSocket──▶ Gemini (→ español) ──▶ tus auriculares
                                         ▲    │
content/main.js (micrófono envuelto) ─tu voz─┘    └─WebSocket──▶ Gemini (→ inglés) ──▶ micrófono virtual ──▶ la llamada
```

- `content/main.js` se ejecuta en la página y envuelve `getUserMedia`: la web recibe un micrófono
  virtual que, con la extensión apagada, es tu voz tal cual, y encendida es la voz traducida.
- `offscreen.js` mantiene dos sesiones de Gemini Live (una por sentido) y se reconecta sola si
  la sesión se corta.
- `lib/gemini-live.js`: cliente WebSocket mínimo, sin SDK.

## Coste

Según la tabla de precios de Google (diciembre de 2026): unos **0,037 $ por minuto de audio** y
sentido en el nivel de pago. Una llamada de 30 min traducida en ambos sentidos cuesta unos 2 $.
El nivel gratuito también funciona, con límites.

## Limitaciones

- Detecta solo el idioma de entrada. Con acentos muy marcados o cambios rápidos de idioma puede fallar.
- La traducción tarda menos de 2 segundos en empezar, pero no es instantánea.
- Tu API key se guarda en `chrome.storage.local` de tu navegador. No compartas la extensión ya configurada.
- Avisa a los demás de que usas un traductor con IA. En algunos sitios es obligatorio pedir consentimiento.

## ¿Te soy útil?

Esta extensión es gratis. Si te ahorra tiempo o te abre puertas, puedes invitarme a un café ☕
(botón en la propia extensión) o pasarte por [son-ia.online](https://son-ia.online/) si necesitas
agentes de llamadas o cualquier desarrollo con IA de voz.

Hecho con 💜 por **[son-ia.online](https://son-ia.online/)**.
