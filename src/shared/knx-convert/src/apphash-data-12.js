export const APP_TABLE_TEXT_12 = `
ApplicationProgram E 0 -
 AdditionalAddressesCount AAC Int32 0 .
 ApplicationNumber AN UInt16 - .
 ApplicationVersion AV Byte - .
 ConvertedFromPreEts4Data CVETS Bool 0 .
 DynamicTableManagement DTM Bool - .
 Id I ApplProgId - *
 IPConfig IP String Tool .
 Linkable L Bool - .
 LoadProcedureStyle LPS String - .
 MaskVersion MV String - .
 OriginalManufacturer OEM String - .
 PeiType PT Byte - .
 PreEts4Style PES Bool 0 .
 ProgramType PrT String - .
 ReplacesVersions RV String - .
AbsoluteSegment E 0 -
 Address A UInt32 - .
 Id I ApplProgId - *
 Size S UInt32 - .
 UserMemory UM Bool 0 .
RelativeSegment E 0 -
 Id I ApplProgId - *
 LoadStateMachine LSM Byte - .
 Offset O UInt32 - .
 Size S UInt32 - .
Data B 0 D
Mask B 0 M
ParameterType E 0 -
 Id I ApplProgId - *
 Name N String - .
TypeNumber E 0 -
 maxInclusive max Int64 - .
 minInclusive min Int64 - .
 SizeInBit S Byte - .
 Type T String - .
TypeFloat E 0 -
 Encoding E String - .
 maxInclusive max Double - .
 minInclusive min Double - .
TypeRestriction E 0 -
 Base B String - .
 SizeInBit S UInt32 - .
Enumeration E 0 -
 BinaryValue BV String - .
 Id I ApplProgId - *
 Value V UInt32 - .
TypeText E 0 -
 SizeInBit S UInt32 - .
TypeTime E 0 -
 maxInclusive max Int64 - .
 minInclusive min Int64 - .
 SizeInBit S Byte - .
 Unit U String - .
TypeDate E 0 -
 DisplayTheYear Y Bool 1 .
 Encoding E String - .
TypeIPAddress E 0 -
 AddressType AT String - .
 Version V String IPv4 .
Parameter E 0 -
 BitOffset BO Byte 0 .
 DefaultUnionParameter DEF Bool 0 .
 Id I ApplProgId - *
 LegacyPatchAlways LPA Bool 0 .
 Offset O UInt32 0 .
 ParameterType PT ApplProgId - .
 Value V DynamicValue - .
Memory E 0 -
 BitOffset BO Byte - .
 CodeSegment C ApplProgId - *
 Offset O UInt32 - .
Property E 0 -
 BitOffset BO Byte - .
 ObjectIndex OI Byte - *
 ObjectType OT UInt16 - .
 Occurrence OC Byte 0 .
 Offset O UInt32 - .
 PropertyId PID Byte - .
ParameterRef E 0 -
 Id I ApplProgId - *
 RefId R ApplProgId - .
 Value V DynamicValue - .
ParameterCalculation E 0 -
 Id I ApplProgId - *
 Language L String - .
RLTransformation S 0 R
LRTransformation S 0 L
ComObjectTable E 0 -
 CodeSegment C ApplProgId - *
 Offset O UInt32 - .
ComObject E 0 -
 Id I ApplProgId - *
 Number N UInt32 - .
 ObjectSize S String - .
ComObjectRef E 0 -
 Id I ApplProgId - *
 ObjectSize S String - .
 RefId R ApplProgId - .
AddressTable E 0 -
 CodeSegment C ApplProgId - .
 MaxEntries ATM UInt32 - .
 Offset O UInt32 - .
AssociationTable E 0 -
 CodeSegment C ApplProgId - .
 MaxEntries ASM UInt32 - .
 Offset O UInt32 - .
Fixup E 0 -
 CodeSegment C ApplProgId - .
 FunctionRef F String - .
Offset S 0 O
LoadProcedure E 0 -
 MergeId M Byte - .
LdCtrlUnload E 1 -
 AppliesTo AT String auto .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
LdCtrlLoad E 1 -
 AppliesTo AT String auto .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
LdCtrlMaxLength E 1 -
 AppliesTo A String auto .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 Size S UInt32 - .
LdCtrlClearCachedObjectTypes E 1 -
 AppliesTo A String auto .
LdCtrlLoadCompleted E 1 -
 AppliesTo AT String auto .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
LdCtrlAbsSegment E 1 -
 Access AC Byte - .
 Address A UInt16 - .
 AppliesTo AT String auto .
 LsmIdx I Byte - .
 MemType M Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 SegFlags SF Byte - .
 SegType ST Byte - .
 Size S UInt32 - .
LdCtrlRelSegment E 1 -
 AppliesTo AT String auto .
 Fill F Byte - .
 LsmIdx I Byte - .
 Mode M Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 Size S UInt32 - .
LdCtrlTaskSegment E 1 -
 Address A UInt16 - .
 AppliesTo AT String auto .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
LdCtrlTaskPtr E 1 -
 AppliesTo AT String auto .
 InitPtr IP UInt16 - .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 SavePtr S UInt16 - .
 SerialPtr SP UInt16 - .
LdCtrlTaskCtrl1 E 1 -
 Address A UInt16 - .
 AppliesTo AT String auto .
 Count C Byte - .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
LdCtrlTaskCtrl2 E 1 -
 Address A UInt16 - .
 AppliesTo AT String auto .
 Callback C UInt16 - .
 LsmIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 Seg0 S0 UInt16 - .
 Seg1 S1 UInt16 - .
LdCtrlWriteProp E 1 -
 AppliesTo AT String auto .
 Count C UInt16 1 .
 InlineData D String - .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
 StartElement S UInt16 1 .
 Verify V Bool - .
LdCtrlCompareProp E 1 -
 AppliesTo AT String auto .
 Count C UInt16 1 .
 InlineData D String - .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
 StartElement S UInt16 1 .
LdCtrlLoadImageProp E 1 -
 AppliesTo AT String auto .
 Count C UInt16 1 .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
 StartElement S UInt16 1 .
LdCtrlInvokeFunctionProp E 1 -
 AppliesTo AT String auto .
 InlineData D String - .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
LdCtrlReadFunctionProp E 1 -
 AppliesTo AT String auto .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
LdCtrlWriteMem E 1 -
 Address A UInt32 - .
 AddressSpace AS String Standard .
 AppliesTo AT String auto .
 InlineData D String - .
 Size S UInt32 - .
 Verify V Bool - .
LdCtrlCompareMem E 1 -
 Address A UInt32 - .
 AddressSpace AS String Standard .
 AppliesTo AT String auto .
 InlineData D String - .
 Size S UInt32 - .
LdCtrlLoadImageMem E 1 -
 Address A UInt32 - .
 AddressSpace AS String Standard .
 AppliesTo AT String auto .
 Size S UInt32 - .
LdCtrlWriteRelMem E 1 -
 AppliesTo AT String auto .
 InlineData D String - .
 ObjIdx I Byte - .
 Offset O UInt32 - .
 Size S UInt32 - .
 Verify V Bool - .
LdCtrlCompareRelMem E 1 -
 AppliesTo AT String auto .
 InlineData D String - .
 ObjIdx I Byte - .
 Offset O UInt32 - .
 Size S UInt32 - .
LdCtrlLoadImageRelMem E 1 -
 AppliesTo AT String auto .
 ObjIdx I Byte - .
 Offset O UInt32 - .
 Size S UInt32 - .
LdCtrlConnect E 1 -
 AppliesTo AT String auto .
LdCtrlDisconnect E 1 -
 AppliesTo AT String auto .
LdCtrlRestart E 1 -
 AppliesTo AT String auto .
LdCtrlMasterReset E 1 -
 AppliesTo AT String auto .
 ChannelNumber CN Byte - .
 EraseCode EC Byte - .
LdCtrlDelay E 1 -
 AppliesTo AT String auto .
 MilliSeconds M UInt16 - .
LdCtrlSetControlVariable E 1 -
 AppliesTo AT String auto .
 Name N String - .
 Value V Bool - .
LdCtrlMapError E 1 -
 AppliesTo AT String auto .
 LdCtrlFilter L Byte 0 .
 MappedError M UInt32 - .
 OriginalError O UInt32 - .
LdCtrlProgressText E 1 -
 AppliesTo AT String auto .
 TextId T UInt32 - .
LdCtrlDeclarePropDesc E 1 -
 AppliesTo AT String auto .
 MaxElements M UInt16 - .
 ObjIdx I Byte - .
 ObjType T UInt16 - .
 Occurrence O Byte 0 .
 PropId P Byte - .
 PropType PT String - .
 ReadAccess R Byte - .
 Writable W Bool - .
 WriteAccess WA Byte - .
LdCtrlClearLCFilterTable E 1 -
 AppliesTo AT String auto .
 UseFunctionProp U Bool 0 .
LdCtrlMerge E 1 -
 MergeId M Byte - .
Options E 0 -
 LineCoupler0912NewProgrammingStyle L Bool 0 .
Extension X 1 B
ParameterBlock E 1 -
 Id I ApplProgId - .
 ParamRefId R ApplProgId - .
ParameterSeparator E 1 -
 Id I ApplProgId - .
ParameterRefRef E 1 -
 AliasName AN String - .
 RefId R ApplProgId - .
choose E 1 -
 ParamRefId R ApplProgId - .
when E 1 -
 default D Bool 0 .
 test T String - .
BinaryDataRef E 1 -
 RefId R ApplProgId - .
ComObjectRefRef E 1 -
 RefId R ApplProgId - .
Assign E 1 -
 SourceParamRefRef S ApplProgId - .
 TargetParamRefRef T ApplProgId - .
 Value V String - .
Rename E 1 -
 Id I ApplProgId - .
 RefId R ApplProgId - .
Channel E 1 -
 Id I ApplProgId - .
 Number N String - .
ChannelIndependentBlock E 1 -
`;
