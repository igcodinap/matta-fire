# Matta Fire - Monitor de Incendios Forestales de Chile

Monitor informativo de detecciones satelitales para Chile, con NASA FIRMS y una estimación diaria del peligro meteorológico. Las detecciones pueden tener retraso y no equivalen a incidentes confirmados ni a alertas oficiales.

**Hecho con amor desde Concon, Chile.**

---

## Caracteristicas

- **Actualizacion cada minuto** - El monitor refresca datos satelitales cada minuto (FIRMS puede tener retraso)
- **Ventana de hasta 48 horas** - Observaciones únicas y grupos de cuadrícula de 0,01 grados en memoria
- **Actividad por cuadrícula** - Clasificación heurística por detecciones, potencia y tiempo entre observaciones; no mide daños
- **Índice meteorológico FWI** - Recurrencia diaria con 90 días de clima, inicialización estimada y fecha de validez explícita
- **Cobertura del suelo** - ESA WorldCover 2020, con estado de carga y reintento
- **Viento regional de referencia** - Punto disponible a menos de 100 km y con datos de hasta 2 horas; no representa viento durante la detección
- **Referencias regionales** - Información contextual; no predicción calibrada
- **WebSocket en vivo** - Actualizaciones push sin recargar pagina
- **Modo claro/oscuro** - Interfaz adaptable
- **Exportacion de datos** - CSV y GeoJSON

---

## Fuentes de Datos

| Fuente | Datos | Actualizacion |
|--------|-------|---------------|
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) | Detecciones de incendios (VIIRS/MODIS) | Cada 1 minuto (puede tener retraso satelital) |
| [Open-Meteo](https://open-meteo.com/) | Clima histórico ERA5, clima reciente y viento | FWI diario; viento cada hora |
| [ESA WorldCover](https://esa-worldcover.org/) | Cobertura del suelo (10 m) | Producto fijo de 2020 |
| [CONAF](https://www.conaf.cl/) | Criterios de riesgo | Referencia solo (no hay feed en vivo) |

### Atribuciones

- Datos de incendios: NASA FIRMS (Fire Information for Resource Management System)
- Datos meteorologicos: Open-Meteo API
- Cobertura vegetal: © ESA WorldCover project 2020
- Estadisticas de riesgo: Basado en datos publicos de CONAF (2002-2025)
- Mapas base: © CARTO

---

## Tecnologias

### Backend
- **Go** - Lenguaje de programacion
- **Huma v2** - Framework REST API
- **WebSocket** - Actualizaciones en tiempo real
- **Cache en memoria** - Observaciones de hasta 48 horas

### Frontend
- **React 18** - Interfaz de usuario
- **Vite** - Build tool
- **Leaflet** - Mapas interactivos
- **react-leaflet** - Componentes React para Leaflet

---

## Instalacion

### Requisitos
- Go 1.21+
- Node.js 18+
- npm o yarn

### Backend

```bash
cd backend
go mod download
go build -o server .
./server
```

El servidor inicia en:
- API REST: `http://localhost:8081`
- WebSocket: `ws://localhost:8081/ws`

### Frontend

```bash
cd frontend
npm install
npm run dev
```

La aplicacion inicia en `http://localhost:3000`

### Variables de Entorno

```
NASA_FIRMS_API_KEY=tu_api_key_aqui
PORT=8081
```

Obtener API key de NASA FIRMS en: https://firms.modaps.eosdis.nasa.gov/api/area/

Para los mapas base, configure una clave de CARTO Basemaps en `frontend/.env.local`:

```
VITE_CARTO_BASEMAPS_API_KEY=su_clave_de_carto_basemaps
```

Reinicie `npm run dev` después de cambiar esta variable. Para producción, vuelva a ejecutar `npm run build`.

---

## Uso

### Controles del Mapa

| Boton | Funcion |
|-------|---------|
| **Calor** | Activa mapa de calor de intensidad |
| **Vegetacion** | Muestra capa de cobertura vegetal |
| **Clusters** | Agrupa marcadores cercanos |
| **CSV** | Exporta datos en formato CSV |
| **GeoJSON** | Exporta datos en formato GeoJSON |

### Filtros Disponibles

- **Satélite** - VIIRS NOAA-20, VIIRS NOAA-21, MODIS
- **Confianza** - Alta, Nominal, Baja (VIIRS textual; MODIS: baja <30, nominal 30–79, alta 80–100)
- **Intensidad** - Extrema, Alta, Media, Baja (basada en FRP)
- **Momento** - Dia, Noche
- **Region** - Todas las regiones de Chile
- **FRP** - Rango de potencia radiativa
- **Fuentes de calor conocidas** - Mostrar u ocultar industria, volcanes, desierto y mar (por defecto se muestran, en gris)

### Interpretacion de Colores

#### Actividad satelital por cuadrícula

| Color | Actividad heurística |
|-------|----------------------|
| Rojo | Muy alta |
| Naranja | Alta |
| Amarillo | Moderada |
| Verde | Baja |
| Rombo gris | Fuente de calor conocida: industria, volcán, desierto o mar (no se cuenta como incendio) |

Los marcadores agrupan observaciones en cuadrículas de 0,01 grados (su ancho varía con la latitud). Los conteos de detecciones y de grupos se muestran por separado. El color combina número de observaciones, FRP máximo y tiempo entre ellas; no confirma que un incendio siga activo ni determina su magnitud física. La reproducción temporal filtra detecciones; no reconstruye el clima ni los indicadores históricos.

### Fuentes de calor conocidas

El satélite no distingue un incendio de una fundición o un volcán: el feed en tiempo real de NASA FIRMS no trae esa información. Por eso el monitor usa una lista de 1.567 celdas de ~1 km donde, entre noviembre de 2000 y junio de 2024, la mayoría de las detecciones no fueron incendios forestales: fundiciones y plantas, puntos de calor repetidos, volcanes, desierto sin vegetación y mar. El análisis está publicado en [/research/](https://forestaleschile.org/research/).

Las detecciones en esas celdas se muestran como un rombo gris con su motivo; **no se ocultan**, porque un incendio real puede empezar al lado de una fábrica. Quedan fuera del ranking de actividad, de `/api/major-fires` y de las alertas de lugares guardados. Se pueden ocultar desde Filtros o con `exclude_known=true` en `/api/fires` y `/api/export`.

Validación: con listas armadas solo con datos anteriores, en las temporadas 2021-22, 2022-23 y 2023-24 la lista reconoció entre el 90% y el 95% de las detecciones que no eran incendios, marcó entre el 0,3% y el 0,6% de las detecciones de vegetación, y ninguno de los 311 incendios grandes de CONAF de esas temporadas quedó con todas sus detecciones del primer día marcadas.

La lista se regenera desde el repositorio de investigación (`langs-for-ai`) con:

```bash
python3 scripts/build_known_sources.py <langs-for-ai>/datos/limpios/focos.csv
```

**Calor repetido (regla en vivo).** La lista termina en junio de 2024 y aparecen faenas nuevas. Por eso el backend descarga cada 6 horas los últimos 10 días de VIIRS (NOAA-20 y NOAA-21) y marca las detecciones de celdas con calor en 6 o más de esos días. En los datos históricos de Suomi NPP y NOAA-20 usados para calibrar la regla (2012-2024) eso pasó solo en el 0,6% de las celdas comunes (395 de 69.265; celdas con vegetación: probablemente incendios largos o quemas repetidas), mientras que las fuentes conocidas lo alcanzan en cerca de 4 de cada 10 de sus días con detecciones. Como los incendios reales también pueden hacerlo, la marca solo agrega una nota en el popup: no cambia colores, conteos ni alertas. El valor viaja como `recent_heat_days`.

#### Riesgo Regional (basado en estadisticas CONAF 2002-2025)
| Region | Nivel |
|--------|-------|
| IX (La Araucania) | Critico |
| VIII (Biobio) | Alto |
| VII (Maule) | Alto |
| V (Valparaiso) | Elevado |
| VI (O'Higgins) | Elevado |
| XVI (Nuble) | Elevado |
| RM (Metropolitana) | Moderado |

---

## API Endpoints

| Endpoint | Metodo | Descripcion |
|----------|--------|-------------|
| `/api/fires` | GET | Detecciones en la ventana disponible, con filtros (`exclude_known=true` quita las fuentes de calor conocidas) |
| `/api/stats` | GET | Estadísticas de grupos de cuadrícula |
| `/api/major-fires` | GET | Grupos con actividad heurística alta/muy alta (sin fuentes de calor conocidas) |
| `/api/regions` | GET | Lista de regiones de Chile |
| `/api/wind` | GET | Datos de viento por coordenadas |
| `/api/fwi` | GET | Indice de Clima de Fuego |
| `/api/export` | GET | Exportar datos (`format=csv` o `format=geojson`) |
| `/ws` | WS | WebSocket para actualizaciones en vivo |

---

## Contratos de datos y recuperación

`/api/fires` y `/api/export` comparten filtros y rechazan parámetros inválidos con HTTP 422. `days=1` selecciona las últimas 24 horas; `days=2` (predeterminado) hasta 48 horas. No se ofrece un archivo histórico persistente. `from_ts` y `to_ts` usan segundos Unix enteros; los filtros de tiempo recientes se anclan a la hora actual. `features` siempre es un arreglo, incluso vacío.

Las fuentes activas son `VIIRS_NOAA20`, `VIIRS_NOAA21` y `MODIS`. El filtro acepta `all`, las etiquetas de la interfaz (`NOAA-20`, `NOAA-21`) y los identificadores NASA terminados en `_NRT`. El filtro histórico `VIIRS_SNPP` sigue identificando solo datos de Suomi NPP. Los navegadores con ese filtro guardado vuelven a mostrar todos los satélites y conservan los demás filtros.

La última observación del mapa y el campo `metadata.latest_observation` de la API y de la exportación GeoJSON corresponden a las detecciones que pasan los filtros. Sin coincidencias, el mapa indica «sin datos» y se omite el campo. La hora de consulta se mantiene independiente.

Los valores de confianza son `low`, `nominal`, `high` y `all`. El valor original se conserva en `confidence` y la categoría normalizada en `confidence_level`.

El FWI usa la recurrencia diaria de 1985/1987, al mediodía estándar, con lluvia de las 24 horas precedentes. Se combinan ERA5 hasta siete días atrás y clima horario reciente de Open-Meteo. Cada cálculo requiere 90 días consecutivos completos y conserva precisión interna; no convierte datos faltantes en cero. Se inicializa una sola vez por historia con FFMC=85, DMC=6 y DC=15. La inicialización y el calentamiento de 90 días son estimados: no hay ajuste de invernada ni calibración local de probabilidad o umbrales. `valid_at`, `history_days`, `initialization`, `method` y `stale` explicitan esos límites. Los resultados completos se reutilizan durante el día; una respuesta parcial conserva ciudades anteriores y puede reintentarse después de un minuto.

Referencia: [guía oficial del sistema FWI](https://publications.gc.ca/collections/collection_2009/nrcan/Fo134-8-2008E.pdf), [Open-Meteo](https://open-meteo.com/en/docs) y [servicio WorldCover de Terrascope](https://docs.terrascope.be/Developers/WebServices/OGC/MapProxy.html).

En `/api/health`, `sources` conserva los conteos y `source_health` informa el resultado de la última consulta de cada satélite. El estado comienza en `pending`, pasa a `ok` si hay detecciones o a `empty` si la respuesta es válida y está vacía. Si falla la consulta, el estado es `failed` aunque queden datos en caché. Los campos `last_success_at` y `latest_observation` indican, cuando existen, la última consulta correcta y la observación más reciente en caché. Una respuesta vacía por sí sola no indica una falla.

El frontend conserva el último resultado, muestra fallos y consulta por HTTP cada 30 segundos si WebSocket está desconectado o lleva 90 segundos sin datos válidos. Las solicitudes HTTP tienen límites de tiempo. WebSocket descarta clientes lentos sin bloquear la ingestión. CORS y WebSocket admiten el mismo origen y desarrollo entre hosts de loopback; producción se sirve con frontend/API bajo el mismo origen, sin una configuración adicional de credenciales.

Los lugares se guardan en el navegador y las entradas corruptas se descartan. Las alertas continúan con el panel cerrado mientras la aplicación permanece abierta; no hay notificaciones con la aplicación cerrada. El permiso de notificación solo se solicita al guardar o activar un lugar.

## Verificación local

```bash
cd backend
go test -count=1 ./...
go test -race -count=1 ./...
go vet ./...
cd ../frontend
npm test
npm run build
```

Las pruebas usan fixtures locales de proveedores y una secuencia numérica publicada de CFFDRS; no requieren NASA ni Open-Meteo en vivo.

---

## Despliegue (Cloudflare)

Producción corre en [Cloudflare Containers](https://developers.cloudflare.com/containers/) en `forestaleschile.org`. El `Dockerfile` de la raíz se ejecuta sin cambios como una sola instancia; un Worker en `cloudflare/` le reenvía todas las solicitudes (HTTP y WebSocket) y un cron cada 5 minutos la mantiene activa para que la ingesta de FIRMS no se detenga entre visitas. Requiere el plan Workers Paid y Docker en ejecución al desplegar.

```bash
cd cloudflare
npm install
npx wrangler secret put NASA_FIRMS_API_KEY   # solo la primera vez
npm run check                                 # tipos, pruebas y despliegue en seco
npm run deploy
npm run logs                                  # registros en vivo
```

Para probar localmente con el contenedor: crear `cloudflare/.dev.vars` con `NASA_FIRMS_API_KEY=...` y ejecutar `npm run dev` (puerto 8787).


### Investigación (`/research`)

Los análisis publicados viven en `frontend/public/research/` y se sirven como páginas estáticas. Para publicar o actualizar uno desde su HTML generado:

```bash
python3 scripts/publish_research.py ruta/al/analisis.html eda-inicial   # queda en /research/eda-inicial/
```

El script agrega un enlace de vuelta a `/research/`. Si es un análisis nuevo, agréguelo también a `frontend/public/research/index.html` (una prueba del frontend verifica que cada página esté listada). Luego `npm run deploy` en `cloudflare/`.

---

## Indicadores de Vigilancia

### Horario de Riesgo Elevado
- **Horario**: 12:00 - 18:00 (hora de Chile)
- El 70,3% de los 2.133 incendios de 200 ha o más de CONAF (1985-2024) con hora de inicio empezó entre las 12:00 y las 17:59 (se excluyen 9 registrados a las 00:00 exactas, probablemente sin hora); el horario anterior (13:00-18:59) reunía el 66,2%. Las horas con más inicios son las 15 h (16,0%) y las 14 h (14,7%).
- Es la hora más seca: en los 2 días previos a 489 incendios de 2019-2024 (clima ERA5 hora a hora), la humedad del aire cae de ~81% a las 6 h a ~39% a las 15 h.
- La hora de inicio de CONAF puede ser la de detección o aviso. Es una referencia, no estima la probabilidad de un incendio.

### Peligro meteorológico (FWI)
- Las clases (5 / 12 / 21 / 38) son las del sistema canadiense. Con 1.930 incendios de 200 ha o más de CONAF (1985-2024, Valparaíso a La Araucanía), el panel explica qué ha significado cada clase: por ejemplo, los días "Muy alto" son uno de cada cinco días del año, pero en ellos empezó el 64% de esos incendios; los "Extremo" son el 1% de los días y el 20% de los incendios.
- El FWI de esa comparación se calculó en un punto de referencia por región (la mediana de las coordenadas de sus incendios grandes de 2019-2024), no en las ciudades del panel. Se parecen en promedio, pero no siempre en los días extremos: en 10 veranos (2015-2024) Concepción tuvo 33 días con FWI de 38 o más y el punto del Biobío 108; en Valparaíso fueron 14 y 14, y en Santiago 45 y 38. Son asociaciones, no causas.

### Viento Alto
- **Umbral informativo**: >=20 km/h en un punto regional de referencia próximo a grupos observados en Chile
- Este indicador es informativo y no equivale a una alerta oficial CONAF

---

## Estructura del Proyecto

```
wildfire-monitor/
├── backend/
│   ├── main.go          # Servidor principal y endpoints
│   ├── fwi.go           # Calculo del Fire Weather Index
│   ├── history.go       # Historial y deduplicacion de incendios
│   ├── known_sources.go # Fuentes de calor conocidas (industria, volcanes...)
│   ├── known_sources_gen.go # Lista generada por scripts/build_known_sources.py
│   ├── recent_heat.go   # Regla en vivo: calor repetido en los últimos 10 días
│   ├── types.go         # Estructuras de datos
│   └── go.mod
├── frontend/
│   ├── src/
│   │   ├── App.jsx      # Componente principal
│   │   ├── App.css      # Estilos globales
│   │   ├── Map.jsx      # Componente del mapa
│   │   ├── FilterPanel.jsx
│   │   ├── TimeSlider.jsx
│   │   └── FWIPanel.jsx
│   ├── package.json
│   └── vite.config.js
└── README.md
```

---

## Contribuir

Las contribuciones son bienvenidas. Por favor:

1. Haz fork del repositorio
2. Crea una rama para tu feature (`git checkout -b feature/nueva-funcion`)
3. Commit tus cambios (`git commit -m 'Agrega nueva funcion'`)
4. Push a la rama (`git push origin feature/nueva-funcion`)
5. Abre un Pull Request

---

## Licencia

Este proyecto esta licenciado bajo la **Licencia MIT** - ver el archivo [LICENSE](LICENSE) para mas detalles.

---

## Creditos

- Desarrollado con la asistencia de [Claude](https://claude.ai) (Anthropic)
- Datos satelitales proporcionados por NASA FIRMS
- Datos de vegetacion por ESA WorldCover
- Inspirado en el trabajo de CONAF protegiendo los bosques de Chile

---

**Hecho con amor desde Concon, Chile**
