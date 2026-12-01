import React, { useMemo, useEffect } from 'react'
import { MapContainer, TileLayer, CircleMarker, Marker, Popup, useMap, GeoJSON, WMSTileLayer, Circle, useMapEvents, Pane, ZoomControl } from 'react-leaflet'
import MarkerClusterGroup from 'react-leaflet-cluster'
import L from 'leaflet'
import 'leaflet.heat'
import { formatAge, formatDetectionTime, groupFires, isKnownSource, knownSourceInfo, severityColor } from './fireUtils'
import KnownSourcePopupContent from './KnownSourcePopup'
import { sanitizePlaces } from './useSavedPlaces'

// Popups keep clear of the map edges and the floating controls, and fit a phone screen
const POPUP_MAX_WIDTH = typeof window === 'undefined' ? 320 : Math.max(220, Math.min(320, window.innerWidth - 80))
const POPUP_OPTIONS = { maxWidth: POPUP_MAX_WIDTH, minWidth: Math.min(240, POPUP_MAX_WIDTH), autoPanPadding: [24, 24], autoPanPaddingTopLeft: [24, 60] }

// Chile center coordinates
const CHILE_CENTER = [-33.45, -70.65]
const DEFAULT_ZOOM = 5

// Keep the viewport on the Chilean theatre — avoid panning into the Atlantic/Pacific void.
// The north edge is loose on purpose: a popup on a northern point (Arica, Chuquicamata)
// is auto-panned into view at country zoom, and a bound near -15 pulled the map back
// over it, cutting the popup's top off.
const CHILE_MAX_BOUNDS = [[-58, -80], [5, -60]]

// Tile layers for themes
const CARTO_BASEMAPS_API_KEY = (import.meta.env.VITE_CARTO_BASEMAPS_API_KEY || '').trim()
const CARTO_KEY_QUERY = CARTO_BASEMAPS_API_KEY ? `?key=${encodeURIComponent(CARTO_BASEMAPS_API_KEY)}` : ''

const TILE_LAYERS = {
  dark: {
    url: `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png${CARTO_KEY_QUERY}`,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  },
  light: {
    url: `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png${CARTO_KEY_QUERY}`,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  }
}

// Severity-based color scale (replaces FRP-based colors)
// Colors describe the observation-group heuristic, not physical damage.
const getFillColor = severityColor

// One marker per grid group, with smaller trail points for earlier detections.
const getRadius = (severity) => {
  switch (severity) {
    case 'major':       return 8
    case 'significant': return 6
    case 'moderate':    return 5
    default:            return 4
  }
}

// Used mid-sentence: "desde el suroeste"
const getWindDirectionLabel = (degrees) => {
  if (degrees === undefined || degrees === null) return ''
  const directions = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste']
  const index = Math.round(degrees / 45) % 8
  return directions[index]
}

// Older detections fade — a 30h-old pixel must not look like a live fire
const getAgeOpacity = (timestamp) => {
  if (!timestamp) return 0.85
  const hours = (Date.now() / 1000 - timestamp) / 3600
  if (hours < 1) return 0.9
  if (hours < 6) return 0.8
  if (hours < 24) return 0.6
  return 0.4
}

// "New" means few detections AND actually recent — not a day-old pixel
const isNewFire = (props) => {
  if (props.detection_count > 2) return false
  if (!props.timestamp) return true
  return (Date.now() / 1000 - props.timestamp) < 6 * 3600
}

const getSeverityLabel = (severity) => {
  switch (severity) {
    case 'major': return 'Muy alta'
    case 'significant': return 'Alta'
    case 'moderate': return 'Moderada'
    default: return 'Baja'
  }
}

const getSeverityDescription = (severity) => {
  switch (severity) {
    case 'major': return 'Actividad satelital muy alta en esta cuadrícula.'
    case 'significant': return 'Actividad satelital alta en esta cuadrícula.'
    case 'moderate': return 'Actividad satelital moderada.'
    default: return 'Actividad satelital baja.'
  }
}

// Heatmap Layer Component — now uses deduplicated fires
function HeatmapLayer({ fires }) {
  const map = useMap()

  useEffect(() => {
    if (!fires?.features?.length) return

    const points = fires.features.map(f => {
      const [lng, lat] = f.geometry.coordinates
      const intensity = Math.min(f.properties.frp / 100, 1)
      return [lat, lng, intensity]
    })

    const heat = L.heatLayer(points, {
      radius: 25,
      blur: 15,
      maxZoom: 10,
      max: 1.0,
      gradient: {
        0.0: 'yellow',
        0.25: 'orange',
        0.5: 'red',
        0.75: 'darkred',
        1.0: 'purple'
      }
    }).addTo(map)

    return () => {
      map.removeLayer(heat)
    }
  }, [map, fires])

  return null
}

// Severity ranking for cluster coloring
const SEVERITY_RANK = { minor: 0, moderate: 1, significant: 2, major: 3 }

// Known heat sources (industry, volcanoes, desert, sea): grey diamonds, a shape
// no fire marker uses, so the difference does not depend on seeing colour.
export const KNOWN_SOURCE_COLOR = '#9ca3af'

const knownSourceIcon = L.divIcon({
  html: '<div class="known-source-diamond"></div>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
  className: 'known-source-marker',
})

const savedPlaceIcon = L.divIcon({
  html: '<div class="saved-place-dot"></div>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
  className: 'saved-place-marker',
})

const userLocationIcon = L.divIcon({
  html: '<div class="user-location-dot"></div>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
  className: 'user-location-marker',
})

// Chilean Regions GeoJSON (simplified but realistic boundaries)
const CHILE_REGIONS = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Arica y Parinacota', code: 'XV' }, geometry: { type: 'Polygon', coordinates: [[[-68.95020116247055, -18.93666603287476], [-69.15993205805428, -19.104799187192388], [-69.88646335211304, -19.034675323405747], [-70.28530398086198, -19.22934160831709], [-70.37736060209672, -18.351595603686363], [-69.86053758494116, -18.17052955074076], [-69.75469138841227, -17.989296110103798], [-69.79625600002727, -17.645914000341158], [-69.46847500013246, -17.498399999303828], [-69.28082045148928, -17.969400962305237], [-69.057030824691, -18.061204970503425], [-69.14236959449944, -18.160514480644647], [-68.95020116247055, -18.93666603287476]]] }},
    { type: 'Feature', properties: { name: 'Tarapacá', code: 'I' }, geometry: { type: 'Polygon', coordinates: [[[-70.13758344887951, -20.192656202932096], [-70.28530398086198, -19.22934160831709], [-69.95381009387926, -19.05173762122221], [-69.42554803320198, -19.024712029745775], [-69.30236669090259, -19.13217542981785], [-68.95020116247055, -18.93666603287476], [-68.40487066672893, -19.416181306532803], [-68.68997060631577, -19.750746296104392], [-68.52819530738412, -19.84552130188522], [-68.5513055559279, -20.021730556706988], [-68.77389363752462, -20.12966730373576], [-68.66051014546898, -20.319044091188164], [-68.73875000030424, -20.4568055558925], [-68.45049722200514, -20.647674999658413], [-68.55284034286218, -20.728366650991706], [-68.53575997637424, -21.064680021735054], [-69.31306999983357, -21.398170000257977], [-69.55138173941263, -21.630078852653384], [-69.6665252026881, -21.463222842761656], [-70.0876861679953, -21.377214818660217], [-70.20691882622447, -20.810672409156428], [-70.13758344887951, -20.192656202932096]]] }},
    { type: 'Feature', properties: { name: 'Antofagasta', code: 'II' }, geometry: { type: 'Polygon', coordinates: [[[-68.54554124641277, -25.29888668988666], [-68.98418064776143, -25.37549636381973], [-69.09823999989753, -25.80176000037524], [-69.50299005201259, -25.948715655914338], [-70.29430017274952, -25.89731626552216], [-70.65729549649782, -26.061007690527294], [-70.73625439253088, -25.822102451534327], [-70.43442357242414, -25.25659120082082], [-70.58016246311065, -24.551593418503657], [-70.3923870578241, -23.579635790368275], [-70.61550620006061, -23.508009724541186], [-70.58218890069487, -23.104859326821106], [-70.28889038156464, -22.910096397031896], [-70.05810064728792, -21.430211184383445], [-69.6665252026881, -21.463222842761656], [-69.55138173941263, -21.630078852653384], [-68.41249021559638, -20.934544567217234], [-67.93915787617838, -22.107931023198], [-67.8831728015469, -22.83213029036803], [-67.18030266854116, -22.81417151399851], [-66.99017820921081, -22.999960027587317], [-67.32261666752828, -24.03416111102769], [-68.24579999928504, -24.395880000625148], [-68.50169990950741, -24.616659941713532], [-68.56809000029327, -24.795549999706164], [-68.34326697405002, -25.11064447639561], [-68.54554124641277, -25.29888668988666]]] }},
    { type: 'Feature', properties: { name: 'Atacama', code: 'III' }, geometry: { type: 'Polygon', coordinates: [[[-68.54554124641277, -25.29888668988666], [-68.38106511946027, -26.17790145622802], [-68.55744096397848, -26.286499994594884], [-68.58801415089972, -26.492060425529473], [-68.26323268862066, -26.9183353341528], [-68.29392768170453, -27.037972907838387], [-68.8587087164719, -27.191255404570438], [-69.1214316205347, -27.898420048234033], [-69.64949037449686, -28.396295749180158], [-69.79173309396282, -29.134665384509564], [-70.01600460313063, -29.31908387386615], [-69.95163572263237, -29.500959463549787], [-70.4592042544084, -29.381884267937355], [-70.5536714526058, -29.044204490450266], [-70.90713824193088, -29.130489840074535], [-71.0597673240343, -29.356642323102154], [-71.20385487407339, -29.18563005470782], [-71.49750067560427, -29.183154827539585], [-71.51713625230717, -28.907785326376235], [-71.16016790097152, -28.358289820555495], [-71.03181668953331, -27.658813526118625], [-70.8996330557856, -27.62291637885858], [-70.97335617238916, -27.16860134272551], [-70.79143804865637, -27.003259730040792], [-70.65729549649782, -26.061007690527294], [-70.29430017274952, -25.89731626552216], [-69.52351064983172, -25.951074434613673], [-69.24585896835397, -25.85931288519872], [-69.09823999989753, -25.80176000037524], [-68.98418064776143, -25.37549636381973], [-68.54554124641277, -25.29888668988666]]] }},
    { type: 'Feature', properties: { name: 'Coquimbo', code: 'IV' }, geometry: { type: 'Polygon', coordinates: [[[-71.65865180800851, -31.081592928622133], [-71.68126679557322, -30.35263817131187], [-71.38879942289667, -30.176951247602656], [-71.41677453379421, -29.99929920375971], [-71.27308964819136, -29.893558936413612], [-71.32668542155938, -29.34660034116151], [-71.49750067560427, -29.183154827539585], [-71.20385487407339, -29.18563005470782], [-71.0597673240343, -29.356642323102154], [-70.90713824193088, -29.130489840074535], [-70.5536714526058, -29.044204490450266], [-70.4592042544084, -29.381884267937355], [-69.95163572263237, -29.500959463549787], [-69.87717505234961, -29.861734555743062], [-69.96383999962212, -30.08830000007662], [-69.80909711697643, -30.153613755341908], [-69.9550626786603, -30.385712257803736], [-70.15428256586928, -30.346517781118493], [-70.26953213365455, -31.043849270837416], [-70.48703270365772, -31.116164316053624], [-70.56922047270699, -31.472800586715195], [-70.4544998374526, -31.84921166913063], [-70.20935677305721, -31.960108299633813], [-70.38764546409026, -32.04580746002271], [-70.32056635470171, -32.269173860709714], [-70.73814337530023, -32.02128720831951], [-71.54151626860674, -32.17735693697753], [-71.65865180800851, -31.081592928622133]]] }},
    { type: 'Feature', properties: { name: 'Valparaíso', code: 'V' }, geometry: { type: 'Polygon', coordinates: [[[-71.54151626860674, -32.17735693697753], [-70.70146455049691, -32.03283444502978], [-70.22507179463638, -32.3224533603926], [-69.99135972485773, -32.91192554392062], [-70.24416216133547, -33.18755729008102], [-70.60383993397599, -32.9422529213464], [-71.01605451179161, -32.97770178143669], [-71.00428539040357, -33.197876115810374], [-71.21525417792357, -33.234371862613784], [-71.34275690811802, -33.41510917079126], [-71.36240039718196, -33.75834881510924], [-71.55263381766467, -33.77129461192469], [-71.72248060339167, -33.95606429733174], [-71.83001696934781, -33.862103100945944], [-71.60460552054234, -33.527811101728204], [-71.73378778141618, -33.09097213163444], [-71.55638563414377, -33.01419385553458], [-71.4312468053481, -32.641633195880665], [-71.40753122794843, -32.39303000124885], [-71.54151626860674, -32.17735693697753]]] }},
    { type: 'Feature', properties: { name: 'Metropolitana', code: 'RM' }, geometry: { type: 'Polygon', coordinates: [[[-70.65987685936565, -32.953636476398756], [-70.24414945197083, -33.187568233814204], [-70.09365049549328, -33.05144350905939], [-70.00165071425982, -33.322757709227204], [-69.79991491184134, -33.28810850278368], [-69.90593447693183, -33.96346386808085], [-69.80658580653109, -34.2480887412729], [-70.05122620423622, -34.28087490046577], [-70.44139217239233, -33.85128926647014], [-70.79543211830969, -33.93170382350781], [-71.07158481880207, -34.184157886491896], [-71.7112334445062, -33.9669665554305], [-71.55263381766467, -33.77129461192469], [-71.36240039718196, -33.75834881510924], [-71.34275690811802, -33.41510917079126], [-71.21525417792357, -33.234371862613784], [-71.00428539040357, -33.197876115810374], [-71.01911667096581, -32.98008146378258], [-70.65987685936565, -32.953636476398756]]] }},
    { type: 'Feature', properties: { name: "O'Higgins", code: 'VI' }, geometry: { type: 'Polygon', coordinates: [[[-72.0003672464185, -34.169563806230116], [-71.83230704989153, -33.90476327217178], [-71.07158481880207, -34.184157886491896], [-70.79543211830969, -33.93170382350781], [-70.44139217239233, -33.85128926647014], [-70.34030893333136, -34.053244492862056], [-70.1702683756077, -34.04827493241608], [-70.00915974070294, -34.394422819378775], [-70.36501960511399, -35.00528871694326], [-71.1348963920924, -34.786411609980526], [-71.69716969350586, -34.934002178875375], [-72.05603690009585, -34.6871315233426], [-72.0003672464185, -34.169563806230116]]] }},
    { type: 'Feature', properties: { name: 'Maule', code: 'VII' }, geometry: { type: 'Polygon', coordinates: [[[-72.03431450824183, -34.68733111478025], [-71.69716969350586, -34.934002178875375], [-71.1348963920924, -34.786411609980526], [-70.36501960511399, -35.00528871694326], [-70.37808570153281, -35.17330817016808], [-70.58214438108772, -35.27295840110261], [-70.41787547570834, -35.352958743496316], [-70.3712754502947, -36.04344922537314], [-70.70558020263236, -36.27204880238913], [-70.71550031717953, -36.4278863307274], [-70.97380743568223, -36.50237712217231], [-71.11276772457474, -36.36190437628519], [-71.33020576913918, -36.54211709308814], [-72.10274944399039, -36.123502971837205], [-72.15185836517789, -36.24738376175103], [-72.37251059620198, -36.257175147845295], [-72.4931178034783, -36.07210598803478], [-72.77814038913601, -36.01399165192374], [-72.56801738611729, -35.79859088455519], [-72.61816120603798, -35.560338580325855], [-72.19838705178158, -35.100510739582454], [-72.03431450824183, -34.68733111478025]]] }},
    { type: 'Feature', properties: { name: 'Ñuble', code: 'XVI' }, geometry: { type: 'Polygon', coordinates: [[[-72.34857510133926, -36.94532792381935], [-72.64827713790318, -36.91839362406391], [-72.60257268072553, -36.72006734802224], [-72.88249607489436, -36.445422208487685], [-72.76569557116096, -36.00572757533618], [-72.3587061025859, -36.15743744764407], [-72.37251059620198, -36.257175147845295], [-72.15185836517789, -36.24738376175103], [-72.10274944399039, -36.123502971837205], [-71.33020576913918, -36.54211709308814], [-71.05915304616157, -36.38755917163397], [-71.00742695975057, -36.682858882838865], [-71.11276616420109, -36.679592984078454], [-71.17983655454151, -36.843450775346994], [-71.08804388079513, -36.93940968567955], [-71.2041248735118, -36.97492254841827], [-71.09622878348833, -37.1096090285261], [-71.51147774187463, -37.00468160999105], [-71.55608256861804, -37.130598433962824], [-72.27443617525196, -37.1947531356121], [-72.18215752910656, -37.046822677814845], [-72.34857510133926, -36.94532792381935]]] }},
    { type: 'Feature', properties: { name: 'Biobío', code: 'VIII' }, geometry: { type: 'Polygon', coordinates: [[[-73.27613827167171, -38.2968944004391], [-73.27463362591016, -38.49005088197786], [-73.36524918773242, -38.40346248632188], [-73.51726410874409, -38.48118170719945], [-73.45445299947498, -38.08180104118131], [-73.68029544198747, -37.62967008648363], [-73.58910902056508, -37.50409007306398], [-73.65703956036644, -37.22998078822267], [-73.19049208669495, -37.16797035493425], [-73.21755528001833, -36.782147320078344], [-73.11901366145874, -36.617069439023645], [-72.99201989604299, -36.732577986935425], [-72.89898874286217, -36.44781066456333], [-72.60257268072553, -36.72006734802224], [-72.64827713790318, -36.91839362406391], [-72.19581647408702, -37.0264128933328], [-72.27443617525196, -37.1947531356121], [-71.55608256861804, -37.130598433962824], [-71.51147774187463, -37.00468160999105], [-71.09622878348833, -37.1096090285261], [-71.21794478221815, -37.2726216737255], [-71.11803714950491, -37.491514472644816], [-71.21141671696363, -37.689226369295795], [-70.99176730942719, -38.111360760609756], [-71.3788061154168, -38.08598560515569], [-71.64350294334893, -38.31403227807203], [-71.75306761897839, -38.035688520893814], [-72.10447522083892, -37.99210094422642], [-72.4001572803367, -37.84261259476358], [-72.49298084812672, -37.646520432531446], [-72.85144850473958, -37.59044549340226], [-73.11649593883888, -37.695183207416626], [-73.02408841139966, -37.80767559761359], [-73.20606529213853, -38.05065511787026], [-73.07684111767017, -38.170464004380506], [-73.27613827167171, -38.2968944004391]]] }},
    { type: 'Feature', properties: { name: 'La Araucanía', code: 'IX' }, geometry: { type: 'Polygon', coordinates: [[[-72.77580920348157, -37.595223991519745], [-72.49298084812672, -37.646520432531446], [-72.4001572803367, -37.84261259476358], [-72.10447522083892, -37.99210094422642], [-71.75306761897839, -38.035688520893814], [-71.64350294334893, -38.31403227807203], [-71.3788061154168, -38.08598560515569], [-70.99557331138587, -38.17074054654737], [-70.98378169169155, -38.429332650536104], [-70.82738096998567, -38.595511659745185], [-70.92505113198985, -38.76354811758276], [-71.42676833804244, -38.92275946567783], [-71.37365553849703, -39.282449240613374], [-71.50654677519404, -39.63520795759156], [-71.92249789273902, -39.421087800645495], [-72.21520472123602, -39.53106829481386], [-72.88509902427846, -39.41543867780024], [-72.85823135646318, -39.288228339744194], [-73.24257240846686, -39.390344766612], [-73.51726433062798, -38.481180268426634], [-73.3652321772342, -38.4034631213029], [-73.27461659295406, -38.490051504947424], [-73.32356713936034, -38.33626864891492], [-73.07684111767017, -38.170464004380506], [-73.20606529213853, -38.05065511787026], [-73.02408841139966, -37.80767559761359], [-73.07406977369617, -37.62927219157598], [-72.77580920348157, -37.595223991519745]]] }},
    { type: 'Feature', properties: { name: 'Los Ríos', code: 'XIV' }, geometry: { type: 'Polygon', coordinates: [[[-72.1163587139323, -39.50968540319415], [-71.93949997104995, -39.42017649600048], [-71.71877587031159, -39.49356433052048], [-71.59209922366585, -39.91236355314891], [-71.67443538721355, -40.10536120138326], [-71.827071769027, -40.091084072177054], [-71.65692880695421, -40.36415025359273], [-71.97138733843462, -40.634355062989805], [-72.60734664704725, -40.68097974189264], [-73.0797510824723, -40.34523588311021], [-73.71472470296133, -40.245262647180446], [-73.67888394972424, -39.965849749876455], [-73.4683757041959, -39.851710766429946], [-73.14522824597762, -39.91747914847813], [-73.26148844361035, -39.85936518046831], [-73.18397286535438, -39.68798647322404], [-73.40308702430518, -39.86942830377517], [-73.24257240846686, -39.390344766612], [-72.85823135646318, -39.288228339744194], [-72.88509902427846, -39.41543867780024], [-72.1163587139323, -39.50968540319415]]] }},
    { type: 'Feature', properties: { name: 'Los Lagos', code: 'X' }, geometry: { type: 'Polygon', coordinates: [[[-72.85032712249902, -41.49569095522934], [-73.16030923213769, -41.79100741792303], [-73.74020673472221, -41.74293449489782], [-73.41279288347054, -41.51011273971051], [-73.77430479224071, -41.56361895124769], [-73.91938647726202, -41.14419745777394], [-73.71472470296133, -40.245262647180446], [-72.60734664704725, -40.68097974189264], [-71.83655219776844, -40.594061117549764], [-71.72756206483179, -42.116925582079986], [-72.17529931861206, -42.14195194083164], [-72.01054810865496, -42.48835196023727], [-72.178710629581, -42.69555251504751], [-71.7296551053078, -43.19859887676195], [-71.93024240085578, -43.45705282023003], [-71.58118318559077, -43.65182470138446], [-71.73699891090891, -44.06703579769381], [-72.33295156957854, -43.67470924648441], [-73.04701613575244, -43.73800548709508], [-72.88512771467201, -43.60360337637647], [-73.06274499677689, -43.322786478702895], [-72.7280885728701, -43.06960055795256], [-72.81683501906386, -42.52356170346843], [-72.50702890645735, -42.5714741865418], [-72.83498081263158, -42.2975591024885], [-72.58823563796125, -42.18803345177879], [-72.40347555189334, -42.48656628147124], [-72.37569750082642, -42.25871842679073], [-72.42663242030542, -41.97809405010522], [-72.87733388455459, -41.914570724952775], [-72.32501159237961, -41.64761763997467], [-72.27710805317763, -41.39056375451615], [-72.57008640654092, -41.715391804189096], [-72.85032712249902, -41.49569095522934]]] }},
    { type: 'Feature', properties: { name: 'Aysén', code: 'XI' }, geometry: { type: 'Polygon', coordinates: [[[-74.43162597812258, -47.72343736424428], [-74.6876208214059, -47.70304807880974], [-74.50382917850308, -47.51442330148979], [-74.21528187047011, -47.72736160169319], [-73.95501713431707, -47.591496891471444], [-74.486054207688, -47.41763084573946], [-73.96909271253645, -47.09489214886632], [-74.19537170842924, -47.1145253675266], [-74.0047400728659, -46.96136694265255], [-74.21967404740619, -46.756854558830604], [-74.96800337865241, -46.74174816402152], [-74.91662685636287, -46.4396526889364], [-75.5763846981984, -46.790668158188666], [-75.34545980250573, -46.71878610835855], [-75.31402928144362, -46.934119287155625], [-75.63921028292003, -46.679264457856966], [-74.74440021605598, -46.21433936485548], [-74.68437960374104, -45.97627261923052], [-75.01494590742938, -46.112259262060135], [-75.05578828074245, -45.8663565815047], [-74.52410565555049, -45.83921289750305], [-74.42390188871225, -46.033836722155975], [-74.42959134251308, -45.80080941951564], [-74.07364548148159, -45.817075682921384], [-74.23147548568657, -46.141121459508234], [-74.00301589681523, -45.98736321623924], [-73.98232891753074, -46.14661091210027], [-74.4373232948771, -46.199895574578925], [-73.82760088493504, -46.348599481500614], [-73.86259737541694, -46.134206397185274], [-73.8636214817903, -46.589684549750785], [-73.42189493911937, -46.3167931685777], [-73.3162433976311, -45.89949907386795], [-73.02652363993035, -45.87231832541797], [-73.51993335199954, -45.848224165860785], [-73.27523148886772, -45.611830356178004], [-73.56450218594448, -45.77954414060197], [-73.28505399337442, -45.31792848817734], [-72.79836748309734, -45.43206782115045], [-73.50992041543239, -45.19773816425873], [-72.58150935764264, -44.50289173535799], [-73.27108488438084, -44.185156496088524], [-72.79778521219815, -43.81819016374777], [-73.03348561123003, -43.72464627133656], [-72.33295156957854, -43.67470924648441], [-71.80758762761974, -43.95492411675795], [-71.79439069337641, -44.414604116302016], [-71.12888381338557, -44.47112239315729], [-71.27654693044497, -44.81001328362786], [-72.06405152083873, -44.75741081196661], [-71.32080057969269, -45.29070865030912], [-71.76041275139116, -45.556326157468085], [-71.6162399027226, -45.974301894233456], [-71.91406703132103, -46.13843347333973], [-71.64779301866815, -46.68830482403282], [-71.95581618114987, -46.81521399642882], [-71.86451367134165, -47.225745053913975], [-72.50057452910725, -47.75230211168691], [-72.22804395531638, -48.31847951711174], [-72.58004655540702, -48.4865802428323], [-72.53004154226574, -48.796240413484384], [-73.14276630514365, -49.21166945170228], [-74.24346249704003, -48.71786114249955], [-74.3597530891704, -48.586910763585784], [-73.83800457787098, -48.40537505668723], [-74.59588622643757, -47.982358935163], [-73.26809434159604, -48.24315772129412], [-73.61944840835721, -47.88812708043393], [-73.20330392575238, -47.95843857665403], [-73.68102889755234, -47.75984906200417], [-73.64426310235477, -47.53879562072406], [-73.86991751669852, -47.826506293729416], [-74.43162597812258, -47.72343736424428]]] }},
    { type: 'Feature', properties: { name: 'Magallanes', code: 'XII' }, geometry: { type: 'Polygon', coordinates: [[[-71.8746359580317, -53.68257499917641], [-72.47766755044765, -53.39396509799018], [-71.86958919491774, -53.225863829032846], [-71.76951949894072, -53.439653615096105], [-72.00485141622958, -53.56670058924748], [-71.82101263063898, -53.522340920037344], [-71.7434916624913, -53.2132228883013], [-71.1192421415422, -52.912389214683344], [-71.55957679947758, -52.56268345052764], [-72.837586136263, -52.539986781002945], [-72.96338640897541, -52.71157876625522], [-72.67225883132429, -52.68036359697466], [-73.12465976346226, -53.11212539709061], [-73.44581369567338, -53.02317713020934], [-73.16544564711701, -52.905375470549096], [-73.57016625425369, -52.81774712170356], [-73.26006789093915, -52.80620091568364], [-73.37268877260743, -52.56808637351078], [-73.72184627075103, -52.754849606618684], [-73.51774892051978, -52.48490183969443], [-73.73411050220118, -52.04530656118614], [-73.36540151505513, -52.22101420353672], [-72.99685619376734, -52.06426664903688], [-73.12862228877438, -52.22442428749736], [-72.92700722442163, -52.28413675405361], [-72.80629482801879, -51.939546374260566], [-72.54327404530272, -52.214087575400015], [-72.94548311292368, -52.49453996640559], [-72.55825664527796, -52.48220383149081], [-72.65966005109269, -51.94432608220798], [-72.45590108544917, -51.77144553784676], [-73.24280590666034, -51.4599153082318], [-72.52950079958383, -51.74122300707367], [-73.29958156252225, -51.5823050382306], [-73.00069260190179, -51.781849908181684], [-73.19832225636054, -51.89481047275629], [-72.91169331768482, -51.852641098156056], [-73.23049986851521, -52.09829293794423], [-73.37046131272388, -51.67298373302516], [-73.27009411269104, -52.161469291854715], [-73.56573994223511, -52.0178126030412], [-73.50207170723428, -51.70166117275452], [-73.91931557952485, -51.62285747780137], [-73.8930675381515, -51.36836343806169], [-73.59289654148343, -51.609291416603575], [-73.68772066010614, -51.198974666157035], [-74.11195714073918, -51.19409262585939], [-74.03390109468577, -50.991198006712736], [-74.24520400069424, -50.96268064541062], [-73.670583448227, -50.93351895952712], [-73.87340241945218, -50.830924765423624], [-73.46853163016966, -50.67745053919027], [-73.7457883349934, -50.534517945072544], [-73.56919819556754, -50.43131773935969], [-74.02876465724859, -50.84258522572039], [-74.28386819390361, -50.48797254186373], [-73.88494101876525, -50.555617750788564], [-74.13693228193131, -50.43782756102374], [-73.99981674186525, -50.36585634421408], [-74.70525594159922, -50.202756941300976], [-74.42762090770032, -50.021228555711104], [-73.97037628739814, -50.27969184774143], [-74.3564027890806, -49.974368446025785], [-73.82538531874582, -49.918777655200344], [-74.32258131744818, -49.88291096349139], [-74.0358179288222, -49.76361564708601], [-74.3060428479773, -49.64257319277496], [-73.73795361356426, -49.64961470233186], [-74.07280830823065, -49.50565684514737], [-74.03686473202951, -49.26974451831865], [-73.78966305509135, -49.34489011002837], [-74.02677735027814, -49.21381885965546], [-74.15147717868265, -49.53573425543798], [-74.39087958440774, -49.38860461984742], [-74.32385613643082, -48.70473288464081], [-73.06779390327111, -49.26848096249565], [-73.52153068233883, -50.15355389550607], [-73.2002831322004, -50.81138426869883], [-72.28561497593756, -50.65989848248372], [-72.44138916225864, -51.58526254257209], [-72.01018150169594, -51.977381874180644], [-69.9954944437351, -52.00070833299102], [-68.41859722161263, -52.33247777832165], [-69.22925191879933, -52.19940287740553], [-69.67062719234639, -52.53836079506948], [-70.86031695517455, -52.72848215684998], [-70.97338234929651, -53.781767188926096], [-71.8746359580317, -53.68257499917641]]] }},
  ]
}

// Region boundaries: neutral grey, non-interactive.
// Red outlines read as "active fire perimeter" on a dark map — they must not.
const regionStyle = {
  color: '#94a3b8',
  weight: 1,
  opacity: 0.35,
  fillOpacity: 0.02,
  interactive: false
}

// ESA WorldCover WMS configuration
const VEGETATION_WMS = {
  url: 'https://mapproxy.terrascope.be/mapproxy/service',
  layers: 'esa-worldcover-map-10m-2020-v1_map',
  attribution: '© ESA WorldCover 2020'
}

function VegetationLayer({ onStatus }) {
  const failed = React.useRef(false)
  const events = useMemo(() => ({
    loading: () => { if (!failed.current) onStatus('loading') },
    tileerror: () => { failed.current = true; onStatus('error') },
    load: () => { if (!failed.current) onStatus('ready') }
  }), [onStatus])
  return <WMSTileLayer url={VEGETATION_WMS.url} layers={VEGETATION_WMS.layers} format="image/png" transparent opacity={0.6} attribution={VEGETATION_WMS.attribution} eventHandlers={events} />
}

// HTML-based fire icon for MarkerClusterGroup (CircleMarker can't be clustered)
// Renders a colored circle with optional white ring for new fires
const fireIcon = (severity, isNew) => {
  const radius = getRadius(severity) * 1.5 // Scale up for divIcon visibility
  const color = getFillColor(severity)

  return L.divIcon({
    html: `<div class="fire-dot${isNew ? ' is-new' : ''}" style="width:${radius * 2}px;height:${radius * 2}px;background:${color}"></div>`,
    iconSize: [radius * 2, radius * 2],
    iconAnchor: [radius, radius],
    className: `fire-cluster-marker${isNew ? ' new-fire-marker' : ''}`,
  })
}

// Cluster icon colored by the WORST severity inside the cluster.
// The default library styling paints small clusters green, which collides
// with the legend's "Menor" green and misrepresents dangerous groups.
const clusterIcon = (cluster) => {
  const markers = cluster.getAllChildMarkers()
  let worst = 'minor'
  markers.forEach(m => {
    const sev = m.options?.severity || 'minor'
    if ((SEVERITY_RANK[sev] ?? 0) > SEVERITY_RANK[worst]) worst = sev
  })
  const count = cluster.getChildCount()
  const color = getFillColor(worst)
  const size = count < 10 ? 34 : count < 50 ? 40 : 46

  return L.divIcon({
    html: `<div class="cluster-bubble" style="width:${size}px;height:${size}px;background:${color};font-size:${size < 40 ? 13 : 15}px">${count}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    className: 'fire-severity-cluster',
  })
}

// Reusable popup content — written for civilians
const FirePopupContent = ({ props }) => {
  const country = props.country || (props.region === 'unknown' ? 'Fuera de Chile' : 'Chile')
  const isChile = country === 'Chile'
  const locationLabel = isChile
    ? (props.region_name || props.region || 'Chile')
    : country
  const ageLabel = formatAge(props.timestamp)
  const severity = props.severity || 'minor'

  return (
    <div className="fire-popup" style={{ '--severity': getFillColor(severity) }}>
      <div className="popup-head">
        <span className="popup-dot" aria-hidden="true" />
        <h3>Grupo de detecciones</h3>
        <span className={`severity-badge ${severity}`}>{getSeverityLabel(severity)}</span>
      </div>
      <p className="fire-description">{getSeverityDescription(severity)} Clasificación heurística; no determina daños ni incidentes independientes.</p>

      <dl className="popup-facts">
        <div>
          <dt>Ubicación</dt>
          <dd>{locationLabel}</dd>
        </div>
        <div>
          <dt>Detectado</dt>
          <dd>
            {formatDetectionTime(props.timestamp)}, {props.daynight === 'D' ? 'de día' : 'de noche'}
            {ageLabel && <span className="fire-age"> · {ageLabel}</span>}
          </dd>
        </div>
        {props.detection_count > 1 && (
          <div>
            <dt>Observaciones</dt>
            <dd>Desde {props.first_seen} ({props.duration})</dd>
          </div>
        )}
      </dl>

      {!isChile && (
        <p className="popup-note warning">
          Detección fuera del territorio chileno incluida por el rectángulo satelital.
        </p>
      )}
      {props.recent_heat_days > 0 && (
        <p className="popup-note">
          <strong>Calor repetido:</strong> los satélites vieron calor en esta cuadrícula en {props.recent_heat_days} de los últimos 10 días.
          Puede ser una instalación industrial que aún no está en nuestra lista, o un incendio que lleva varios días.
        </p>
      )}
      {props.wind_available && (
        <div className="fire-wind-info">
          <p><strong>Viento regional de referencia:</strong> {props.wind_speed?.toFixed(0)} km/h desde el {getWindDirectionLabel(props.wind_direction)}.</p>
          <p className="popup-fineprint">
            {props.wind_location} · {props.wind_distance_km?.toFixed(0)} km del punto · {new Date(props.wind_observed_at).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}.
            No representa el viento durante la detección ni una simulación de propagación.
          </p>
        </div>
      )}
      {(severity === 'major' || severity === 'significant') && (
        <div className="fire-emergency-tip">
          Si ve humo o fuego, llame al <strong>132</strong> (Bomberos) o al <strong>130</strong> (CONAF)
        </div>
      )}
    </div>
  )
}

// Moves the map when the app asks: the whole country, a saved place, the user's area
function ViewController({ request }) {
  const map = useMap()
  useEffect(() => {
    if (!request) return
    const animate = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (request.kind === 'chile') {
      map.flyTo(CHILE_CENTER, DEFAULT_ZOOM, { animate, duration: 0.8 })
    } else if (request.kind === 'area') {
      const bounds = L.latLng(request.lat, request.lng).toBounds(request.radiusKm * 2000)
      map.flyToBounds(bounds, { animate, duration: 0.8, padding: [32, 32], maxZoom: 12 })
    }
  }, [map, request])
  return null
}

// Captures map clicks for saved-place picking
function MapClickHandler({ onMapClick }) {
  useMapEvents({
    click(e) {
      onMapClick?.(e.latlng)
    }
  })
  return null
}

function Map({ fires, theme, showHeatmap, showClusters, showVegetation, savedPlaces, onMapClick, vegetationAttempt, onVegetationStatus, viewRequest, userLocation }) {
  const tileLayer = TILE_LAYERS[theme] || TILE_LAYERS.dark

  const allGroups = useMemo(() => groupFires(fires?.features), [fires])
  // Known heat sources are drawn apart from fires: grey, never clustered or heat-mapped
  const fireGroups = useMemo(() => allGroups.filter(({ main }) => !isKnownSource(main.properties)), [allGroups])
  const knownGroups = useMemo(() => allGroups.filter(({ main }) => isKnownSource(main.properties)), [allGroups])

  // Trail dots — past detection positions, rendered behind main markers
  const trailMarkers = useMemo(() => {
    return allGroups.flatMap(({ trail }) =>
      trail.map((feature, i) => {
        const [lng, lat] = feature.geometry.coordinates
        return (
          <CircleMarker
            key={`trail-${feature.properties.grid_id || `${lat}-${lng}`}-${i}`}
            center={[lat, lng]}
            radius={2}
            fillColor={isKnownSource(feature.properties) ? KNOWN_SOURCE_COLOR : getFillColor(feature.properties.severity)}
            fillOpacity={0.25}
            color="transparent"
            weight={0}
            interactive={false}
          />
        )
      })
    )
  }, [allGroups])

  // Known heat sources: one grey diamond per cell, in a pane below the fire markers
  const knownMarkers = useMemo(() => {
    return knownGroups.map(({ main }) => {
      const [lng, lat] = main.geometry.coordinates
      const props = main.properties
      const info = knownSourceInfo(props.known_source)
      return (
        <Marker
          key={`known-${props.grid_id || `${lat}-${lng}-${props.timestamp}`}`}
          position={[lat, lng]}
          icon={knownSourceIcon}
          pane="known-sources"
          opacity={getAgeOpacity(props.timestamp)}
          title={`${info.label}${props.known_source_name ? `: ${props.known_source_name}` : ''}. Probablemente no es un incendio forestal.`}
        >
          {/* The Pane context would otherwise put the popup under the fire markers */}
          <Popup pane="popupPane" {...POPUP_OPTIONS}><KnownSourcePopupContent props={props} /></Popup>
        </Marker>
      )
    })
  }, [knownGroups])

  // Main fire markers — one per unique fire (CircleMarker for non-clustered mode)
  const markers = useMemo(() => {
    return fireGroups.map(({ main }) => {
      const [lng, lat] = main.geometry.coordinates
      const props = main.properties
      const isNew = isNewFire(props)
      const opacity = getAgeOpacity(props.timestamp)

      return (
        <CircleMarker
          key={`fire-${props.grid_id || `${lat}-${lng}-${props.timestamp}`}`}
          center={[lat, lng]}
          radius={getRadius(props.severity)}
          fillColor={getFillColor(props.severity)}
          fillOpacity={opacity}
          color={isNew ? '#ffffff' : 'transparent'}
          weight={isNew ? 2 : 0}
          className={isNew ? 'new-fire-marker' : ''}
        >
          <Popup {...POPUP_OPTIONS}><FirePopupContent props={props} /></Popup>
        </CircleMarker>
      )
    })
  }, [fireGroups])

  // Clustered markers — use Marker + divIcon since MarkerClusterGroup can't cluster CircleMarker
  const clusteredMarkers = useMemo(() => {
    return fireGroups.map(({ main }) => {
      const [lng, lat] = main.geometry.coordinates
      const props = main.properties
      const isNew = isNewFire(props)
      const location = props.region_name || props.country || 'Chile'

      return (
        <Marker
          key={`fire-cluster-${props.grid_id || `${lat}-${lng}-${props.timestamp}`}`}
          position={[lat, lng]}
          icon={fireIcon(props.severity, isNew)}
          severity={props.severity}
          opacity={getAgeOpacity(props.timestamp)}
          title={`Actividad ${getSeverityLabel(props.severity).toLowerCase()} en ${location}`}
        >
          <Popup {...POPUP_OPTIONS}><FirePopupContent props={props} /></Popup>
        </Marker>
      )
    })
  }, [fireGroups])

  // Heatmap uses deduplicated fires (main marker of each group)
  const heatmapFires = useMemo(() => {
    if (!fireGroups.length) return null
    return { features: fireGroups.map(g => g.main) }
  }, [fireGroups])

  return (
    <MapContainer
      center={CHILE_CENTER}
      zoom={DEFAULT_ZOOM}
      minZoom={4}
      maxBounds={CHILE_MAX_BOUNDS}
      maxBoundsViscosity={0.8}
      scrollWheelZoom={true}
      zoomControl={false}
      style={{ height: '100%', width: '100%' }}
    >
      <TileLayer
        attribution={tileLayer.attribution}
        url={tileLayer.url}
      />
      {/* Bottom right, like most map apps: the top corners hold the tools and layers */}
      <ZoomControl position="bottomright" zoomInTitle="Acercar" zoomOutTitle="Alejar" />
      <ViewController request={viewRequest} />

      {onMapClick && <MapClickHandler onMapClick={onMapClick} />}

      {/* Vegetation layer (ESA WorldCover) */}
      {showVegetation && <VegetationLayer key={vegetationAttempt} onStatus={onVegetationStatus} />}

      {/* Region boundaries — neutral, non-interactive */}
      <GeoJSON
        data={CHILE_REGIONS}
        style={regionStyle}
      />

      {/* Heatmap layer */}
      {showHeatmap && heatmapFires && <HeatmapLayer fires={heatmapFires} />}

      {/* Trail dots — always visible outside heatmap mode */}
      {!showHeatmap && trailMarkers}

      {/* Known heat sources: grey diamonds under the fire markers */}
      <Pane name="known-sources" style={{ zIndex: 390 }}>
        {!showHeatmap && knownMarkers}
      </Pane>

      {/* Fire markers — clustered or flat */}
      {!showHeatmap && showClusters && (
        <MarkerClusterGroup
          chunkedLoading
          maxClusterRadius={50}
          spiderfyOnMaxZoom
          iconCreateFunction={clusterIcon}
        >
          {clusteredMarkers}
        </MarkerClusterGroup>
      )}
      {!showHeatmap && !showClusters && markers}

      {/* The user's own position, only after they ask for it */}
      {userLocation && (
        <>
          {userLocation.accuracy > 100 && userLocation.accuracy < 20000 && (
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={userLocation.accuracy}
              pathOptions={{ color: '#0ea5e9', weight: 1, fillColor: '#0ea5e9', fillOpacity: 0.08, interactive: false }}
            />
          )}
          <Marker position={[userLocation.lat, userLocation.lng]} icon={userLocationIcon} title="Su ubicación aproximada" zIndexOffset={1000}>
            <Popup {...POPUP_OPTIONS}>
              <div className="place-popup">
                <strong>Su ubicación aproximada</strong>
                <p>No se guarda: solo se usa para mover el mapa.</p>
              </div>
            </Popup>
          </Marker>
        </>
      )}

      {/* Saved places markers and circles */}
      {sanitizePlaces(savedPlaces).map(place => (
        <React.Fragment key={place.id}>
          <Marker
            position={[place.lat, place.lng]}
            icon={savedPlaceIcon}
            title={place.name}
          >
            <Popup {...POPUP_OPTIONS}>
              <div className="place-popup">
                <strong>{place.name}</strong>
                <p>Radio de alerta: {place.radiusKm} km</p>
                <p>Avisos: {place.notify ? 'activados' : 'desactivados'}</p>
              </div>
            </Popup>
          </Marker>
          <Circle
            center={[place.lat, place.lng]}
            radius={place.radiusKm * 1000}
            pathOptions={{
              color: '#3b82f6',
              fillColor: '#3b82f6',
              fillOpacity: 0.05,
              weight: 2,
              dashArray: '5, 5'
            }}
          />
        </React.Fragment>
      ))}
    </MapContainer>
  )
}

export default Map
