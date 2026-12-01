// The fixed part of a Cerberus .zcz wireline job (6z.84): every field the program writes, with neutral values, worked out
// from files it exported. zcz.ts puts a simulation in it. No Cerberus text, picture or code is in here.

export const FORCE_OPTIONS = { ToolYieldSafetyFactor: 0.8, WorkingLimitSafetyFactor: 0.5, WorkingLimitSafetyFactor_StuckTool: 0.65, TractorPullSafetyMargin: 200, RealAxialMonitoring: false, RealAxialForceDistance: 0,
  TubingForceModel: 0, WeakPoint_Included: true, WeakpointType: 1, WeakPointLow: 0, WeakPointHi: 0, TempCorrection_Included: true, WeakPointHighlight_Disabled: true,
  WeakPointSafetyFactor: 0.7, WeakPointSafetyFactorInDB: 0, WeakPoint_BH: '', OverpullFactor: 70, BuckledProductionTubing_Included: false, MicroTortuosity_Included: false,
  ApplyTortuosityToOpenHole: false, TortuosityOption: 0, JarActivation_Included: false, JarFiringForce: 0, JarFiringDepth: 0, JarSetting: 1, AdditionalNormalForce_RIH_Bottom: 0,
  AdditionalNormalForce_RIH_Top: 0, AdditionalNormalForce_POOH_Bottom: 0, AdditionalNormalForce_POOH_Top: 0, AdditionalNormalForce_Included: false, AdditionalNormalForce_RIH_Included:
  true, AdditionalNormalForce_POOH_Included: true, Agitator_Included: false, AgitatorRunDepthAll: true, AgitatorRunDepthFrom: 0, AgitatorRunDepthTo: -1, AgitatorFrictionReductionRatio: 13,
  CollapseModel: 0, Ovality: 0.02, CollapseSafetyFactor: 0.8, FricVariation_Included: false, FricVariation_RIH_DataCount: 5, FricVariation_RIH_FFmin: 0.2, FricVariation_RIH_FFmax: 0.4,
  FricVariation_POOH_DataCount: 5, FricVariation_POOH_FFmin: 0.2, FricVariation_POOH_FFmax: 0.4, TripDepthStep: 100, SmartTripMode: true, SecondDepthStepMode: false, SecondTripDepthStep: 100,
  SecondTripDepthStart: 100, SecondTripDepthEnd: 200, MaxCalcLength: 100, StressMode: 1, BendingStress_Included: true, UseStressRatio: false, AllowTorque: false, AllowRotation: false,
  UseEffectiveWallThickness: false, CatastrophicBucklingSafetyFactor: 0.5, UseSnubbingBHA: false, PressureCalculationType: 0, UseRoughness: true, PipeRoughness: 0.00186, AnnularRoughness:
  0.00186, Eccentricity: 0.75, EqAnnularDiameter: 1, UseDPCorrection: true, UseTempEffectOnViscosity: false, UseDragReduction: false, FluidDragModel: 4, MultiphaseFluidModel: 1, ToolModel: 0,
  LockupModel: 1, HBLModel: 0, UseStiffStrModel: false, MinCriticalDLS: 30, CompressionValue: 0, MaxRIHSpeed: 300, UseEffectiveForceForStretch: false, UseWeightInWater: false,
  DrumCrushThresholdPercentage: 0.25, DrumCrushCaution: 2, DrumCrushWarning: 3, ThermalExpansion_Included: true, TempEffectOnStretch_Included: false, ConnectedInteriorWires: 0,
  ConnectedOuterWires: 0, AllowRIHPOOH: true, NozzleCD: 0.95, UseProjectDefinedCoF: false, ProjectDefinedCoF_RIH: 0.3, ProjectDefinedCoF_POOH: 0.25, Force: null };
/** [prefix, mode, order, limit 1, limit 2, response] */
export const REPORT_ROWS = [['B1', 2, 11, 0, 0, 0], ['B2', 2, 12, 0, 0, 0], ['TR1', 0, 13, 600, 800, 0], ['F1', 0, 14, 50, 20, 0], [null, 0, 15, 0, 0, 0], [null, 0, 16, 0, 0, 0], [null, 0, 17, 0, 0, 0], [null, 0, 18,
  0, 0, 0], [null, 0, 19, 0, 0, 0], [null, 0, 20, 0, 0, 0], ['MD1', 0, 21, 0, 0, 0], ['MD1', -1, 22, 150, 75, 0], ['MD3', 0, 23, 0, 0, 4], ['F2', 0, 24, 50, 20, 5], ['MD1', 0, 25, 150, 100,
  0], ['MD2', 0, 26, 0, 0, 3], ['MD2', -1, 27, 150, 75, 0], ['MD4', 0, 28, 0, 0, 3], ['MD4', 0, 29, 0, 0, 3], [null, 0, 30, 0, 0, 6], [null, 0, 31, 0, 0, 0], ['T7', 0, 32, 148.8889, 176.6667,
  0], ['T8', 0, 33, 10000, 15000, 0], ['T3', 2, 34, 0, 0, 0], ['T4', 2, 35, 0, 0, 6], ['T5', 0, 36, 50, 70, 0], ['T6', 0, 37, 1, 0.25, 0], ['T10', 0, 38, 100, 50, 6], ['C1', 0, 39, 200, 0, 0],
  ['C2', 0, 40, 40, 50, 0], ['T9', 0, 41, 0, 0, 0], ['C5', 0, 42, 30, 50, 0], ['C3', 0, 43, 3000, 5000, 0], ['WP2', 0, 44, 0, 0, 0], ['WP3', 0, 45, 3000, 5000, 5], ['ER1', 0, 46, 0, 0, 3],
  [null, 0, 47, 0, 0, 0], ['C4', 0, 48, 0, 0, 0], [null, 0, 49, 0, 0, 0], ['C6', 0, 50, 0, 0, 0], ['MD1', -1, 51, 150, 75, 5], ['C7', 0, 52, 0, 0, 0]];
export const SENSITIVITY = { AgitatorRatio: false, ToolString: false, Depth: false, FOE_RIH: false, FOE_POOH: false, Tractor_RIH: false, Tractor_POOH: false, Friction: false, FrictionType: 0, LockupDepth: false,
  MaxOP: false, MaxPUF: false, MaxPUF_MaxTens: false, MaxPUF_MaxTensYield: false, MaxPUF_SW: false, MaxSDF: false, MaxSDF_MaxComp: false, MaxSDF_MaxCompYield: false, MaxSDF_SW: false, Pipe:
  false, PipeDiameter: false, PipeFluid: false, PipeFluidDensity: false, PipeGasRate: false, PipeLiquidRate: false, PipeWall: false, PipeYield: false, POOH_MaxSW: false, POOH_MaxTension:
  false, POOH_MaxYield: false, POOH_MinSW: false, POOH_MinTension: false, RIH_MinSW: false, RIH_MinTension: false, RPM: false, Speed: false, TOE: false, Well: false, WellFluid: false,
  WellFluidDensity: false, WellGasRate: false, WellLiquidRate: false, WHP: false, SensitivitySetting: null };
export const RISERLESS_JAR = { PinMaterialIdx: 0, PinSizeIdx: 0, NumOfPins: 1, SlowdownDistFraction: 0.8, ToolstringDepth: 0, StrokeDistance: 0, TripDataIdx: 0, Force: null };
export const PUMPDOWN = { MinPumpRateRange: 0, MaxPumpRateRange: 1000, ToolDepthFrom: 0, ToolDepthTo: 0, ToolDepthIncrement: 100, MaxWellheadPressure: 10000, UseWHPVsPumpRate: false, PumpdownRateVsWHPs: [], Force:
  null };
export const FIELD_DATA = { IsWeightNormalizedforWHP: false, IsFiltered: false, LastCalculatedRow: '00000000-0000-0000-0000-000000000000', Data: [], FilteredData: [], Info: [], Force: null };
export const SCENARIO_OPTIONS = { MaxCalcLength: 0, ForceOptions: { RunAgitator: false, YieldSafetyFactor: 0, ProjectScenarioOption: null }, HydraulicOptions: { IncludeReelCalc: false, IncludeFluidCorrectionFactor: false,
  IncludeSolidsTransport: false, IncludePowerLawDragReduction: false, IncludeReservoir: false, IncludeFluidTempEffect: false, IncludeRoughness: false, Roughness: 0, AnnularRoughness: 0.0018,
  PressureAccuracy: 1, EquivDiamType: 1, Eccentricity: 0.75, TimeMode: 0, IncludSurgeSwab: false, PipeVelocity: 0, MaxFluidLoading: 1, FluidLoadMethod: 0, FillRemovalMethod: 0,
  MaxSegmentLength: 100, TempViscCorrelation: 0, SolidsTransportModel: 0, PenetrationRate: 3, MultiphaseModel: 0, ProjectScenarioOption: null }, ProjectScenario: null };
export const SITE_DATA = { Geometry: { ArchLength: 0, ArchRadius: 72, ReelToArchLength: 0, ZeroDepthToInjectorLength: 0, UnSupportedCTLength: 14, CTWellSite: null }, JobEquipment: { Vehicle_Id: null, Cabin_Id: null,
  PowerPack_Id: null, GuideArch_Id: null, Injector_Id: null, Strippers: [], BOPs: [], CTWellSite: null }, JobPersonnels: [], ProjectScenario: null };
export const RESERVOIR = { Top: 0, Bottom: 0, Pressure: 0, Fluid: null, Model: 0, LiqFlow: 0, GasFlow: 0, BPPressure: 0, DrainageRadius: 0, Exponent: 0, PerformanceCoefficient: 0, Permeability: 0, ProductivityIndex:
  0, SkinFactor: 0, WellboreRadius: 0, Well: null };
export const PERFORATION = { Top: 0, Bottom: 0, NSPF: 0, Well: null };
export const WELL_TYPE = { Location: 0, RefPt: 0, Height: 0, WaterDepth: 0, RiserOD: 0, RiserID: 0, RiserFrictionIn: 0, RiserFrictionOut: 0, IsRiserless: false, OceanDensity: 8.4, OceanViscosity: 1.5,
  OceanCurrentSpdUnitIdx: 0, MudLine: 0, Well: null };
export const SECTION = { SectionType: 2, Top: 0, Bottom: 0, ODia: 0, IDia: 0, MuIn: 0.3, MuOut: 0.25, Weight: 0, OHTopOfCement: 0, OHMuIn: -1, OHMuOut: -1, OHHoleSize: -1, OrderIndex: 1,
  DrillPipeSectionType: -1, YieldStrength: 80000, ConnectorOD: 0, AdjustedWeightPerFoot: 0, TransformAction: 0, Well: null, Features: [] };
export const TORTUOSITY = [{ Index: 0, DepthFrom: 20000, DepthTo: 0, Period: 10, Amplitude: 0.5, InclinationMagnitude: 0, AzimuthMagnitude: 0, TortuosityType: 0, TransformAction: 0, Well: null }, { Index: 0,
  DepthFrom: 20000, DepthTo: 0, Period: 100, Amplitude: 0, InclinationMagnitude: 1, AzimuthMagnitude: 1, TortuosityType: 1, TransformAction: 0, Well: null }];
export const FLUID = { FluidType: 1, RheologyModel: 1, LiquidDensity: 8.33, GasType: 1, GasDensity: 0.967, FoamModel: 1, FoamBaseFluidGUID: null, FoamGasType: 1, MultiphaseType: 1, CorrectionFactor: 1, Editable:
  false, ViscometerParam: { DR600: 0, DR300: 0, DR200: 0, DR100: 0, DR60: 0, DR30: 0, DR20: 0, DR10: 0, DR6: 0, DR3: 0, DR2: 0, DR1: 0, Temperature: 140, TorsionSpring: 3, RotorBobCombination:
  1, Fluid: null }, MultiphaseParam: { OilGravity: 30, MPGasType: 3, MPGasDens: 0.75, WaterFraction: 0, WaterDens: 1, GLR: 0, Fluid: null }, EmpiricalParam: { n: 1, K: 0.002088, a_ST: 0, b_ST:
  0, a_CT: 0, b_CT: 0, OrderIndex: 0, Fluid: null }, RheologyParam: [{ NewtonianVisc: 0.879923, PV: 0.879923, YP: 0, n: 1, K: 0.001837, HB_n: 1, HB_K: 0.001837, HB_YS: 0, Temperature: 140,
  FannData: '', OrderIndex: 1, TransformAction: 0, Fluid: null }] };
export const WIRELINE = { Conductors: 1, Length: 100000, NominalDiameter: 0.288, WeightInAir: 0.157, WeightInWater: 0.13, Type: 0, DrumCrushCaution: 2, DrumCrushWarning: 3, MaxTemperatureRating: 400,
  SafetyFactorFreeTool: 0.5, SafetyFactorStuckTool: 0.65, Strength: 10200, Stretch: 1.55, Editable: false, MinSheaveDiameter: 16, OperationalMinSheaveDiameter: 17, OperationalApproved: true,
  UnitName: '', FrictionReduction: 0, SafetyFactorBreakWeakPoint: 0.7, DiameterOfInteriorWire: 0, DiameterOfOuterWire: 0, TotalNumberOfInteriorWires: 0, TotalNumberOfOuterWires: 0,
  InteriorWireBreakingStrength: 0, OuterWireBreakingStrength: 0, Splices: [] };
export const TOOL = { NominalOD: 2, NominalID: 1, Length: 0, Weight: 0, MaximumOD: 2, TimeAtMaxTemp: -1, Manufacturer: '', PartNumber: '', Comment: '', Yield: 100000, Youngs: 30000000, TensileStrength: -1,
  MaxTemperatureRating: -1, MaxPressureRating: -1, Location: 0, UpperConnSize: '', LowerConnSize: '', UpperConnType: '', LowerConnType: '', Category: '<not specified>', OrderInToolString: 1,
  ToolOK: false, NozzleCD: 0.95, ToolString: null, ToolBoxId: null, ToolBox: null };
export const PROFILE = { Direction: 1, AnnularLiquidRate: 0, AnnularGasRate: 0, BackTension: 0, ToolUserPressureDrop: 0, MotorUserPressureDrop: 0, CirculatingPressure: 0, ForceOnEnd: 0, LiquidRate: 0, GasRate: 0,
  Speed: 300, StripperFriction: 0, SurfaceRotation: 0, Top: 0, Bottom: 0, TorqueOnEnd: 0, TractorForceOnEnd: 0, WHP: 0, Comment: null, Engaged: false, TargetTension: 0, Performance: 0,
  OrderIndex: 1, TransformAction: 0, ForceScenario: null };
export const WELL = { Depth: 0, Comments: '', Client: '', Field: '', Info_Location: '', County: '', State: '', Country: '', Latitude: '', Longitude: '', UWI: '', H2S: false, CO2: false, H2SConc: 0, CO2Conc:
  0, TempDepth: 0, ViewDirection: 0, TempCalcMode: 0 };
