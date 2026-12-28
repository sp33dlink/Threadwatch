import { prefs } from "./prefs.js";
import { nkey } from "./state.js";

/* ---------- Matter data helpers ---------- */
export const A = (n, ep, cl, at) => n && n.attributes ? n.attributes[`${ep}/${cl}/${at}`] : undefined;
export const F = (o, idx, name) => o == null ? undefined : (o[String(idx)] !== undefined ? o[String(idx)] : o[name]);
export const has = (n, ep, cl) => {
  const sl = A(n, ep, 29, 1);
  if (Array.isArray(sl) && sl.map(Number).includes(cl)) return true;
  const pre = `${ep}/${cl}/`;
  return Object.keys(n.attributes || {}).some(k => k.startsWith(pre));
};
export function endpoints(n) {
  const s = new Set();
  for (const k of Object.keys(n.attributes || {})) s.add(Number(k.split("/")[0]));
  return [...s].sort((a, b) => a - b);
}
export function deviceTypes(n, ep) {
  const l = A(n, ep, 29, 0);
  return Array.isArray(l) ? l.map(e => Number(F(e, 0, "deviceType"))) : [];
}
export function clustersOf(n, ep) {
  const s = new Set();
  for (const k of Object.keys(n.attributes || {})) { const p = k.split("/"); if (Number(p[0]) === ep) s.add(Number(p[1])); }
  return [...s].sort((a, b) => a - b);
}
function b64ToBytes(s) { try { const b = atob(s); return Uint8Array.from(b, c => c.charCodeAt(0)); } catch (e) { return null; } }
export function toHex(v, pad = 16) {
  if (v == null) return null;
  if (typeof v === "string") {
    if (/^(0x)?[0-9a-f]+$/i.test(v) && v.replace(/^0x/i, "").length >= 12) return v.replace(/^0x/i, "").toUpperCase().padStart(pad, "0");
    const b = b64ToBytes(v); if (!b) return null;
    return [...b.slice(-8)].map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase().padStart(pad, "0");
  }
  try { return BigInt(v).toString(16).toUpperCase().padStart(pad, "0"); } catch (e) { return null; }
}
export function ipv4FromB64(s) {
  const b = b64ToBytes(s); return b && b.length === 4 ? [...b].join(".") : null;
}
export function ipv6FromB64(s) {
  const b = b64ToBytes(s); if (!b || b.length !== 16) return null;
  const parts = []; for (let i = 0; i < 16; i += 2) parts.push(((b[i] << 8) | b[i + 1]).toString(16));
  return parts.join(":").replace(/(^|:)0(:0)+(:|$)/, "::");
}

export const DT = {
  14:"Aggregator",15:"Generic Switch",17:"Power Source",18:"OTA Requestor",19:"Bridged Node",20:"OTA Provider",21:"Contact Sensor",
  22:"Root Node",25:"Secondary Network Interface",34:"Speaker",39:"Mode Select",43:"Fan",44:"Air Quality Sensor",45:"Air Purifier",
  65:"Water Freeze Detector",66:"Water Valve",67:"Water Leak Detector",68:"Rain Sensor",112:"Refrigerator",114:"Room Air Conditioner",
  115:"Laundry Washer",116:"Robot Vacuum",117:"Dishwasher",118:"Smoke/CO Alarm",10:"Door Lock",11:"Door Lock Controller",
  256:"On/Off Light",257:"Dimmable Light",259:"On/Off Light Switch",260:"Dimmer Switch",261:"Color Dimmer Switch",262:"Light Sensor",
  263:"Occupancy Sensor",266:"On/Off Plug",267:"Dimmable Plug",268:"Color Temperature Light",269:"Extended Color Light",
  272:"Mounted On/Off Control",273:"Mounted Dimmable Load",514:"Window Covering",515:"Window Covering Controller",768:"Heating/Cooling Unit",
  769:"Thermostat",770:"Temperature Sensor",771:"Pump",773:"Pressure Sensor",774:"Flow Sensor",775:"Humidity Sensor",777:"Heat Pump",
  1292:"EV Charger",1293:"Device Energy Management",1296:"Electrical Sensor",2128:"On/Off Sensor",
};
export const UTILITY_DT = new Set([14,17,18,19,20,22,25,1293]);
export const CL = {
  3:"Identify",4:"Groups",5:"Scenes",6:"On/Off",8:"Level Control",29:"Descriptor",30:"Binding",31:"Access Control",40:"Basic Information",
  41:"OTA Provider",42:"OTA Requestor",43:"Localization",44:"Time Format",45:"Unit Localization",46:"Power Source Configuration",47:"Power Source",
  48:"General Commissioning",49:"Network Commissioning",50:"Diagnostic Logs",51:"General Diagnostics",52:"Software Diagnostics",
  53:"Thread Network Diagnostics",54:"Wi-Fi Network Diagnostics",55:"Ethernet Network Diagnostics",56:"Time Synchronization",
  57:"Bridged Device Basic Info",59:"Switch",60:"Admin Commissioning",62:"Operational Credentials",63:"Group Key Management",64:"Fixed Label",
  65:"User Label",69:"Boolean State",70:"ICD Management",80:"Mode Select",91:"Air Quality",92:"Smoke CO Alarm",128:"Boolean State Configuration",
  129:"Valve Configuration and Control",144:"Electrical Power Measurement",145:"Electrical Energy Measurement",152:"Device Energy Management",
  156:"Power Topology",257:"Door Lock",258:"Window Covering",513:"Thermostat",514:"Fan Control",516:"Thermostat UI Config",768:"Color Control",
  1024:"Illuminance",1026:"Temperature",1027:"Pressure",1028:"Flow",1029:"Relative Humidity",1030:"Occupancy Sensing",1036:"CO",1037:"CO₂",
  1043:"NO₂",1045:"Ozone",1066:"PM2.5",1067:"Formaldehyde",1068:"PM1",1069:"PM10",1070:"TVOC",1071:"Radon",
};
const GLOBAL_AT = {65528:"GeneratedCommandList",65529:"AcceptedCommandList",65530:"EventList",65531:"AttributeList",65532:"FeatureMap",65533:"ClusterRevision"};
const MEAS = {0:"MeasuredValue",1:"MinMeasuredValue",2:"MaxMeasuredValue",3:"Tolerance"};
const CONC = {0:"MeasuredValue",1:"MinMeasuredValue",2:"MaxMeasuredValue",3:"PeakMeasuredValue",4:"PeakMeasuredValueWindow",5:"AverageMeasuredValue",6:"AverageMeasuredValueWindow",7:"Uncertainty",8:"MeasurementUnit",9:"MeasurementMedium",10:"LevelValue"};
const AT = {
  3:{0:"IdentifyTime",1:"IdentifyType"},
  6:{0:"OnOff",16384:"GlobalSceneControl",16385:"OnTime",16386:"OffWaitTime",16387:"StartUpOnOff"},
  8:{0:"CurrentLevel",1:"RemainingTime",2:"MinLevel",3:"MaxLevel",15:"Options",16:"OnOffTransitionTime",17:"OnLevel",16384:"StartUpCurrentLevel"},
  29:{0:"DeviceTypeList",1:"ServerList",2:"ClientList",3:"PartsList",4:"TagList"},
  40:{0:"DataModelRevision",1:"VendorName",2:"VendorID",3:"ProductName",4:"ProductID",5:"NodeLabel",6:"Location",7:"HardwareVersion",8:"HardwareVersionString",9:"SoftwareVersion",10:"SoftwareVersionString",11:"ManufacturingDate",12:"PartNumber",13:"ProductURL",14:"ProductLabel",15:"SerialNumber",16:"LocalConfigDisabled",17:"Reachable",18:"UniqueID",19:"CapabilityMinima",20:"ProductAppearance",21:"SpecificationVersion",22:"MaxPathsPerInvoke"},
  47:{0:"Status",1:"Order",2:"Description",11:"BatVoltage",12:"BatPercentRemaining",13:"BatTimeRemaining",14:"BatChargeLevel",15:"BatReplacementNeeded",16:"BatReplaceability",17:"BatPresent",18:"ActiveBatFaults",19:"BatReplacementDescription",20:"BatCommonDesignation",25:"BatQuantity",26:"BatChargeState",31:"EndpointList"},
  49:{0:"MaxNetworks",1:"Networks",2:"ScanMaxTimeSeconds",3:"ConnectMaxTimeSeconds",4:"InterfaceEnabled",5:"LastNetworkingStatus",6:"LastNetworkID",7:"LastConnectErrorValue",10:"ThreadVersion"},
  51:{0:"NetworkInterfaces",1:"RebootCount",2:"UpTime",3:"TotalOperationalHours",4:"BootReason",5:"ActiveHardwareFaults",6:"ActiveRadioFaults",7:"ActiveNetworkFaults",8:"TestEventTriggersEnabled"},
  53:{0:"Channel",1:"RoutingRole",2:"NetworkName",3:"PanId",4:"ExtendedPanId",5:"MeshLocalPrefix",6:"OverrunCount",7:"NeighborTable",8:"RouteTable",9:"PartitionId",10:"Weighting",11:"DataVersion",12:"StableDataVersion",13:"LeaderRouterId",64:"Rloc16"},
  54:{0:"Bssid",1:"SecurityType",2:"WiFiVersion",3:"ChannelNumber",4:"Rssi"},
  57:{1:"VendorName",3:"ProductName",5:"NodeLabel",10:"SoftwareVersionString",15:"SerialNumber",17:"Reachable",18:"UniqueID"},
  59:{0:"NumberOfPositions",1:"CurrentPosition",2:"MultiPressMax"},
  69:{0:"StateValue"},
  70:{0:"IdleModeDuration",1:"ActiveModeDuration",2:"ActiveModeThreshold"},
  80:{0:"Description",1:"StandardNamespace",2:"SupportedModes",3:"CurrentMode",4:"StartUpMode",5:"OnMode"},
  91:{0:"AirQuality"},
  92:{0:"ExpressedState",1:"SmokeState",2:"COState",3:"BatteryAlert",4:"DeviceMuted",5:"TestInProgress",6:"HardwareFaultAlert",7:"EndOfServiceAlert"},
  144:{0:"PowerMode",1:"NumberOfMeasurementTypes",2:"Accuracy",4:"Voltage",5:"ActiveCurrent",8:"ActivePower"},
  145:{0:"Accuracy",1:"CumulativeEnergyImported",2:"CumulativeEnergyExported",3:"PeriodicEnergyImported",4:"PeriodicEnergyExported"},
  257:{0:"LockState",1:"LockType",2:"ActuatorEnabled",3:"DoorState"},
  258:{0:"Type",7:"ConfigStatus",8:"CurrentPositionLiftPercentage",9:"CurrentPositionTiltPercentage",10:"OperationalStatus",11:"TargetPositionLiftPercent100ths",12:"TargetPositionTiltPercent100ths",13:"EndProductType",14:"CurrentPositionLiftPercent100ths",15:"CurrentPositionTiltPercent100ths",23:"Mode"},
  513:{0:"LocalTemperature",3:"AbsMinHeatSetpointLimit",4:"AbsMaxHeatSetpointLimit",5:"AbsMinCoolSetpointLimit",6:"AbsMaxCoolSetpointLimit",17:"OccupiedCoolingSetpoint",18:"OccupiedHeatingSetpoint",21:"MinHeatSetpointLimit",22:"MaxHeatSetpointLimit",23:"MinCoolSetpointLimit",24:"MaxCoolSetpointLimit",27:"ControlSequenceOfOperation",28:"SystemMode",30:"ThermostatRunningMode",41:"ThermostatRunningState"},
  514:{0:"FanMode",1:"FanModeSequence",2:"PercentSetting",3:"PercentCurrent",4:"SpeedMax",5:"SpeedSetting",6:"SpeedCurrent"},
  768:{0:"CurrentHue",1:"CurrentSaturation",2:"RemainingTime",3:"CurrentX",4:"CurrentY",7:"ColorTemperatureMireds",8:"ColorMode",15:"Options",16384:"EnhancedCurrentHue",16385:"EnhancedColorMode",16394:"ColorCapabilities",16395:"ColorTempPhysicalMinMireds",16396:"ColorTempPhysicalMaxMireds"},
  1024:MEAS,1026:MEAS,1027:MEAS,1028:MEAS,1029:MEAS,
  1030:{0:"Occupancy",1:"OccupancySensorType",2:"OccupancySensorTypeBitmap",3:"HoldTime"},
};
for (const c of [1036,1037,1043,1045,1066,1067,1068,1069,1070,1071]) AT[c] = CONC;
export const attrName = (cl, at) => (AT[cl] && AT[cl][at]) || GLOBAL_AT[at] || ("Attribute " + at);
export const clName = cl => CL[cl] || ("Cluster 0x" + cl.toString(16).padStart(4, "0"));
export const ROLE = {0:"Unspecified",1:"Unassigned",2:"Sleepy end device",3:"End device",4:"REED",5:"Router",6:"Leader"};
export const ROLE_SHORT = {2:"Sleepy",3:"End device",4:"REED",5:"Router",6:"Leader"};

/* node-level info */
export function nodeName(n) {
  const k = nkey(n.node_id);
  if (prefs.aliases[k]) return prefs.aliases[k];
  const label = A(n, 0, 40, 5);
  if (label && String(label).trim()) return String(label).trim();
  const p = A(n, 0, 40, 3);
  return p ? String(p) : `Node ${k}`;
}
export function nodeNetwork(n) {
  const fm = A(n, 0, 49, 65532);
  const ifs = A(n, 0, 51, 0);
  let thread = false, wifi = false, eth = false;
  if (typeof fm === "number") { wifi = !!(fm & 1); thread = !!(fm & 2); eth = !!(fm & 4); }
  if (Array.isArray(ifs)) for (const i of ifs) { const t = Number(F(i, 7, "type")); if (t === 4) thread = true; if (t === 1) wifi = true; if (t === 2) eth = true; }
  if (A(n, 0, 53, 1) !== undefined || A(n, 0, 53, 0) !== undefined) thread = true;
  return { thread, wifi, eth };
}
export function threadInfo(n) {
  const role = A(n, 0, 53, 1);
  let ext = null;
  const ifs = A(n, 0, 51, 0);
  if (Array.isArray(ifs) && ifs.length) {
    const ti = ifs.find(i => Number(F(i, 7, "type")) === 4) || ifs[0];
    ext = toHex(F(ti, 4, "hardwareAddress"));
  }
  return {
    role: typeof role === "number" ? role : null,
    channel: A(n, 0, 53, 0), name: A(n, 0, 53, 2), rloc16: A(n, 0, 53, 64),
    ext, neighbors: A(n, 0, 53, 7), routes: A(n, 0, 53, 8),
  };
}
