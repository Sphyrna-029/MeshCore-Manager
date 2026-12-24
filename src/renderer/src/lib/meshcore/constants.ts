// Companion protocol constants, taken from MeshCore examples/companion_radio/MyMesh.cpp.

/** Protocol version this client understands (sent in CMD_DEVICE_QUERY). */
export const APP_TARGET_VER = 3
/** The app's name, also sent to the radio when connecting. */
export const APP_NAME = 'MeshCore Manager'

export const MAX_TEXT_LEN = 160 // bytes, BaseChatMesh MAX_TEXT_LEN
export const MAX_PATH_SIZE = 64
export const MAX_GROUP_DATA_LENGTH = 165
export const OUT_PATH_UNKNOWN = 0xff
export const PUB_KEY_SIZE = 32

export const Ble = {
  service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  rx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', // app writes
  tx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', // firmware notifies
} as const

export const SerialFrame = { incoming: 0x3e, outgoing: 0x3c } as const

export const Cmd = {
  AppStart: 1,
  SendTxtMsg: 2,
  SendChannelTxtMsg: 3,
  GetContacts: 4,
  GetDeviceTime: 5,
  SetDeviceTime: 6,
  SendSelfAdvert: 7,
  SetAdvertName: 8,
  AddUpdateContact: 9,
  SyncNextMessage: 10,
  SetRadioParams: 11,
  SetRadioTxPower: 12,
  ResetPath: 13,
  SetAdvertLatLon: 14,
  RemoveContact: 15,
  ShareContact: 16,
  ExportContact: 17,
  ImportContact: 18,
  Reboot: 19,
  GetBattAndStorage: 20,
  SetTuningParams: 21,
  DeviceQuery: 22,
  ExportPrivateKey: 23,
  ImportPrivateKey: 24,
  SendRawData: 25,
  SendLogin: 26,
  SendStatusReq: 27,
  HasConnection: 28,
  Logout: 29,
  GetContactByKey: 30,
  GetChannel: 31,
  SetChannel: 32,
  SignStart: 33,
  SignData: 34,
  SignFinish: 35,
  SendTracePath: 36,
  SetDevicePin: 37,
  SetOtherParams: 38,
  SendTelemetryReq: 39,
  GetCustomVars: 40,
  SetCustomVar: 41,
  GetAdvertPath: 42,
  GetTuningParams: 43,
  SendBinaryReq: 50,
  FactoryReset: 51,
  SendPathDiscoveryReq: 52,
  SetFloodScopeKey: 54,
  SendControlData: 55,
  GetStats: 56,
  SendAnonReq: 57,
  SetAutoAddConfig: 58,
  GetAutoAddConfig: 59,
  GetAllowedRepeatFreq: 60,
  SetPathHashMode: 61,
  SendChannelData: 62,
  SetDefaultFloodScope: 63,
  GetDefaultFloodScope: 64,
  SendRawPacket: 65,
  RunCliCommand: 66,
} as const

export const Resp = {
  Ok: 0,
  Err: 1,
  ContactsStart: 2,
  Contact: 3,
  EndOfContacts: 4,
  SelfInfo: 5,
  Sent: 6,
  ContactMsgRecv: 7,
  ChannelMsgRecv: 8,
  CurrTime: 9,
  NoMoreMessages: 10,
  ExportContact: 11,
  BattAndStorage: 12,
  DeviceInfo: 13,
  PrivateKey: 14,
  Disabled: 15,
  ContactMsgRecvV3: 16,
  ChannelMsgRecvV3: 17,
  ChannelInfo: 18,
  SignStart: 19,
  Signature: 20,
  CustomVars: 21,
  AdvertPath: 22,
  TuningParams: 23,
  Stats: 24,
  AutoAddConfig: 25,
  AllowedRepeatFreq: 26,
  ChannelDataRecv: 27,
  DefaultFloodScope: 28,
  CliReply: 29,
} as const

export const Push = {
  Advert: 0x80,
  PathUpdated: 0x81,
  SendConfirmed: 0x82,
  MsgWaiting: 0x83,
  RawData: 0x84,
  LoginSuccess: 0x85,
  LoginFail: 0x86,
  StatusResponse: 0x87,
  LogRxData: 0x88,
  TraceData: 0x89,
  NewAdvert: 0x8a,
  TelemetryResponse: 0x8b,
  BinaryResponse: 0x8c,
  PathDiscoveryResponse: 0x8d,
  ControlData: 0x8e,
  ContactDeleted: 0x8f,
  ContactsFull: 0x90,
} as const

export const ErrCode = {
  UnsupportedCmd: 1,
  NotFound: 2,
  TableFull: 3,
  BadState: 4,
  FileIoError: 5,
  IllegalArg: 6,
} as const

export const ErrMessage: Record<number, string> = {
  1: 'Command not supported by this firmware',
  2: 'Not found',
  3: 'Table or queue full',
  4: 'Device busy',
  5: 'Storage error on device',
  6: 'Invalid argument',
}

export const AdvType = { None: 0, Chat: 1, Repeater: 2, Room: 3, Sensor: 4 } as const
export type AdvTypeValue = (typeof AdvType)[keyof typeof AdvType]

export const AdvTypeName: Record<number, string> = {
  0: 'Unknown',
  1: 'Companion',
  2: 'Repeater',
  3: 'Room server',
  4: 'Sensor',
}

export const TxtType = { Plain: 0, CliData: 1, SignedPlain: 2, CliCommand: 3 } as const

export const StatsType = { Core: 0, Radio: 1, Packets: 2 } as const

export const BinaryReq = {
  GetStatus: 0x01,
  KeepAlive: 0x02,
  GetTelemetry: 0x03,
  GetAvgMinMax: 0x04,
  GetAccessList: 0x05,
  GetNeighbours: 0x06,
  /** Web room firmware: which of chat, pages, forum and mail are on. Others don't answer. */
  GetWebFeatures: 0x57,
} as const

export const ContactFlag = {
  Favourite: 0x01,
  TelemBase: 0x02,
  TelemLocation: 0x04,
  TelemEnvironment: 0x08,
  RemoteCli: 0x10,
} as const

export const AutoAdd = {
  OverwriteOldest: 0x01,
  Chat: 0x02,
  Repeater: 0x04,
  Room: 0x08,
  Sensor: 0x10,
} as const

export const TelemMode = { Deny: 0, AllowFlags: 1, AllowAll: 2 } as const
export const AdvertLocPolicy = { None: 0, Share: 1 } as const

export const AclRole = { Guest: 0, ReadOnly: 1, ReadWrite: 2, Admin: 3 } as const

/** Built-in public channel key. */
export const PUBLIC_CHANNEL_SECRET = '8b3387e9c5cdea6ac9e5edbaa115cd72'

export const RouteType = { TransportFlood: 0, Flood: 1, Direct: 2, TransportDirect: 3 } as const
export const PayloadType = {
  Req: 0x00,
  Response: 0x01,
  TxtMsg: 0x02,
  Ack: 0x03,
  Advert: 0x04,
  GrpTxt: 0x05,
  GrpData: 0x06,
  AnonReq: 0x07,
  Path: 0x08,
  Trace: 0x09,
  Multipart: 0x0a,
  Control: 0x0b,
  RawCustom: 0x0f,
} as const

export const PayloadTypeName: Record<number, string> = {
  0x00: 'REQ',
  0x01: 'RESPONSE',
  0x02: 'TXT_MSG',
  0x03: 'ACK',
  0x04: 'ADVERT',
  0x05: 'GRP_TXT',
  0x06: 'GRP_DATA',
  0x07: 'ANON_REQ',
  0x08: 'PATH',
  0x09: 'TRACE',
  0x0a: 'MULTIPART',
  0x0b: 'CONTROL',
  0x0f: 'RAW_CUSTOM',
}

export const RouteTypeName: Record<number, string> = {
  0: 'T-FLOOD',
  1: 'FLOOD',
  2: 'DIRECT',
  3: 'T-DIRECT',
}
