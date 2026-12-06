# Lanzamiento: post, descarga, Mailrelay, SEO y Analytics

## 1. Post del blog (borrador)
Archivo: `docs/blog-post.html`. Se pega en WordPress en un bloque **HTML personalizado**, igual que los otros posts.

| Campo (Rank Math) | Valor |
| --- | --- |
| Slug | `traductor-voz-tiempo-real-videollamadas` |
| Título SEO (≤60) | Traductor de voz en tiempo real gratis para Meet, Teams y Zoom |
| Meta descripción (≤155) | Extensión gratis de Chrome que traduce tus videollamadas de voz a voz en tiempo real con IA. Hablas en español y te oyen en inglés. |
| Palabra clave principal | traductor de voz en tiempo real |
| Secundarias | traductor simultáneo, traductor google meet, traductor para videollamadas, traductor teams, traductor zoom, traductor de voz gratis |
| Categoría | Automatizaciones y funciones para los agentes (o crear «Herramientas gratis») |
| Imagen destacada | `docs/popup.png` (alt: «Traductor de voz en tiempo real para Google Meet, Teams y Zoom») |

Marcadores que hay que sustituir antes de publicar:
- `{{IMG_POPUP}}`: URL de `docs/popup.png` subida a la biblioteca de medios.
- `{{MAILRELAY_FORM_URL}}`: URL del formulario de Mailrelay del grupo «Traductor Live» (`https://son-ia.ipzmarketing.com/f/XXXX`).

Lleva schema JSON-LD (`SoftwareApplication` + `FAQPage`). Rank Math añade el de `Article`.

## 2. Página de descarga (borrador, noindex)
Archivo: `docs/download-page.html`. Página con slug `traductor-live-descarga`, que **no** sale en menús ni en el sitemap (Rank Math → Avanzado → Robots: `noindex`).

Marcadores: `{{ZIP_URL}}` (el .zip subido a medios), `{{VERSION}}` y `{{COFFEE_URL}}` (si lo dejas tal cual, el botón del café se oculta).

## 3. Mailrelay
1. Crea el grupo **Traductor Live**.
2. Crea un formulario de suscripción para ese grupo, con doble confirmación (opt-in) y la casilla de privacidad (RGPD). Su URL va en `{{MAILRELAY_FORM_URL}}`.
3. Email de bienvenida/confirmación del grupo: «Aquí tienes tu traductor» con un botón a
   `https://son-ia.online/traductor-live-descarga/?utm_source=mailrelay&utm_medium=email&utm_campaign=traductor_live`.
4. En los informes de esa campaña, Mailrelay muestra **qué suscriptor concreto hizo clic** en el enlace de descarga: ahí sabes *quién* se la ha descargado.

## 4. Analytics (GA4 `G-8FED2MBQ3K`, la que ya usa la web)
| Evento | Cuándo | Para qué |
| --- | --- | --- |
| `traductor_cta_click` (`cta`) | Clic en los botones del post | Interés |
| `traductor_form_view` | El formulario aparece en pantalla | Embudo |
| `traductor_form_start` | Primer clic dentro del formulario | Embudo |
| `generate_lead` | Visita a la página de descarga (solo se llega desde el email) | **Email confirmado** → márcalo como evento clave |
| `traductor_download` (`version`) | Clic en «Descargar .zip» | **Descarga** → márcalo como evento clave |
| `traductor_apikey_click`, `traductor_coffee_click`, `traductor_faq_open` | Clics secundarios | Activación / apoyo |

En GA4 → Administrar → Eventos clave, marca `generate_lead` y `traductor_download`. Para verlo de un vistazo, crea una exploración de embudo con: vista del post → `traductor_form_view` → `generate_lead` → `traductor_download`.

GA4 no guarda emails, porque está prohibido enviar datos personales a Analytics. El *quién* sale de Mailrelay; el *cuántos y de dónde* sale de GA4.
