/* LLRP Protocol Handler
 * Low Level Reader Protocol (LLRP) 1.1 Implementation
 * Für Impinj R420 und andere LLRP-kompatible Reader
 */

const EventEmitter = require('events');

// LLRP Message Types
const LLRP_MSG = {
  GET_READER_CAPABILITIES: 1,
  GET_READER_CAPABILITIES_RESPONSE: 11,
  ADD_ROSPEC: 20,
  ADD_ROSPEC_RESPONSE: 30,
  DELETE_ROSPEC: 21,
  DELETE_ROSPEC_RESPONSE: 31,
  START_ROSPEC: 22,
  START_ROSPEC_RESPONSE: 32,
  STOP_ROSPEC: 23,
  STOP_ROSPEC_RESPONSE: 33,
  ENABLE_ROSPEC: 24,
  ENABLE_ROSPEC_RESPONSE: 34,
  DISABLE_ROSPEC: 25,
  DISABLE_ROSPEC_RESPONSE: 35,
  GET_ROSPECS: 26,
  GET_ROSPECS_RESPONSE: 36,
  RO_ACCESS_REPORT: 61,
  KEEPALIVE: 62,
  KEEPALIVE_ACK: 72,
  READER_EVENT_NOTIFICATION: 63,
  ENABLE_EVENTS_AND_REPORTS: 64,
  SET_READER_CONFIG: 3,
  SET_READER_CONFIG_RESPONSE: 13,
  CLOSE_CONNECTION: 14,
  CLOSE_CONNECTION_RESPONSE: 4
};

// LLRP Parameter Types
const LLRP_PARAM = {
  EPC_DATA: 13,
  ROSpecID: 9,
  TagReportData: 240,
  EPCData: 13,
  RFSurveyReportData: 237,
  C1G2_PC: 12,
  C1G2_CRC: 11,
  PeakRSSI: 6,
  ChannelIndex: 7,
  FirstSeenTimestampUTC: 2,
  LastSeenTimestampUTC: 1
};

class LLRPReader extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.messageId = 1;
    this.connected = false;
  }

  // Buffer für unvollständige Nachrichten
  appendToBuffer(data) {
    this.buffer = Buffer.concat([this.buffer, data]);
  }

  // LLRP Nachricht aus Buffer extrahieren
  extractMessage() {
    if (this.buffer.length < 10) {
      return null; // Zu kurz für LLRP Header
    }

    // LLRP Header: 10 Bytes (2 Byte Reserved, 1 Byte Version, 1 Byte Type, 4 Byte Length, 4 Byte ID)
    const messageLength = this.buffer.readUInt32BE(2);
    
    if (this.buffer.length < messageLength) {
      return null; // Nachricht noch nicht vollständig
    }

    const message = this.buffer.slice(0, messageLength);
    this.buffer = this.buffer.slice(messageLength);
    
    return message;
  }

  // LLRP Header erstellen
  createHeader(messageType, messageLength) {
    const header = Buffer.alloc(10);
    
    // Byte 0-1: Reserved + Version (10 Bit reserved, 3 Bit version = 1, 3 Bit reserved)
    header.writeUInt16BE(0x0400, 0); // Version 1
    
    // Byte 2-5: Message Type (10 Bit) + Length (22 Bit)
    const typeAndLength = (messageType << 22) | messageLength;
    header.writeUInt32BE(typeAndLength, 2);
    
    // Byte 6-9: Message ID
    header.writeUInt32BE(this.messageId++, 6);
    
    return header;
  }

  // LLRP Parameter erstellen
  createParameter(paramType, data) {
    // TLV Format: 1 bit reserved, 10 bit type, 5 bit reserved, 16 bit length
    const length = 4 + data.length;
    const header = Buffer.alloc(4);
    
    const typeAndLength = (paramType << 16) | length;
    header.writeUInt32BE(typeAndLength, 0);
    
    return Buffer.concat([header, data]);
  }

  // ROSpec erstellen (Reader Operation Specification)
  createROSpec(roSpecId = 1) {
    const rospec = Buffer.alloc(0);
    
    // ROSpec Parameter würde hier aufgebaut
    // Vereinfachte Version - in Produktion müsste das detaillierter sein
    
    return rospec;
  }

  // Nachricht senden
  sendMessage(messageType, payload = Buffer.alloc(0)) {
    const messageLength = 10 + payload.length;
    const header = this.createHeader(messageType, messageLength);
    const message = Buffer.concat([header, payload]);
    
    if (this.socket && this.socket.writable) {
      this.socket.write(message);
      return true;
    }
    return false;
  }

  // LLRP Nachricht parsen
  parseMessage(buffer) {
    if (buffer.length < 10) return null;

    const typeAndLength = buffer.readUInt32BE(2);
    const messageType = (typeAndLength >> 22) & 0x3FF;
    const messageLength = typeAndLength & 0x3FFFFF;
    const messageId = buffer.readUInt32BE(6);

    return {
      type: messageType,
      length: messageLength,
      id: messageId,
      payload: buffer.slice(10)
    };
  }

  // Tag Report parsen
  parseTagReport(payload) {
    const tags = [];
    let offset = 0;

    while (offset < payload.length) {
      if (offset + 4 > payload.length) break;

      const paramHeader = payload.readUInt32BE(offset);
      const paramType = (paramHeader >> 16) & 0x3FF;
      const paramLength = paramHeader & 0xFFFF;

      if (paramType === LLRP_PARAM.TagReportData) {
        const tagData = this.parseTagReportData(payload.slice(offset + 4, offset + paramLength));
        if (tagData.epc) {
          tags.push(tagData);
        }
      }

      offset += paramLength;
    }

    return tags;
  }

  // Tag Report Data parsen
  parseTagReportData(data) {
    const tag = {
      epc: null,
      rssi: null,
      channel: null,
      firstSeen: null,
      lastSeen: null
    };

    let offset = 0;

    while (offset < data.length) {
      if (offset + 4 > data.length) break;

      const paramHeader = data.readUInt32BE(offset);
      const paramType = (paramHeader >> 16) & 0x3FF;
      const paramLength = paramHeader & 0xFFFF;

      const paramData = data.slice(offset + 4, offset + paramLength);

      switch (paramType) {
        case LLRP_PARAM.EPCData:
          // EPC ist nach dem Header (2 Byte für EPC Length in Bits)
          if (paramData.length >= 2) {
            const epcLengthBits = paramData.readUInt16BE(0);
            const epcBytes = Math.ceil(epcLengthBits / 8);
            tag.epc = paramData.slice(2, 2 + epcBytes).toString('hex').toUpperCase();
          }
          break;

        case LLRP_PARAM.PeakRSSI:
          if (paramData.length >= 1) {
            tag.rssi = paramData.readInt8(0);
          }
          break;

        case LLRP_PARAM.ChannelIndex:
          if (paramData.length >= 2) {
            tag.channel = paramData.readUInt16BE(0);
          }
          break;

        case LLRP_PARAM.FirstSeenTimestampUTC:
          if (paramData.length >= 8) {
            tag.firstSeen = paramData.readBigUInt64BE(0);
          }
          break;

        case LLRP_PARAM.LastSeenTimestampUTC:
          if (paramData.length >= 8) {
            tag.lastSeen = paramData.readBigUInt64BE(0);
          }
          break;
      }

      offset += paramLength;
    }

    return tag;
  }

  // Verbindung herstellen
  connect(socket) {
    this.socket = socket;
    this.connected = true;
    this.buffer = Buffer.alloc(0);

    this.socket.on('data', (data) => {
      this.appendToBuffer(data);
      
      let message;
      while ((message = this.extractMessage()) !== null) {
        this.handleMessage(message);
      }
    });

    this.socket.on('close', () => {
      this.connected = false;
      this.emit('disconnected');
    });

    this.socket.on('error', (err) => {
      this.emit('error', err);
    });

    // Nach Verbindung: Reader Capabilities abfragen
    setTimeout(() => {
      this.getReaderCapabilities();
    }, 100);
  }

  // Nachricht verarbeiten
  handleMessage(buffer) {
    const msg = this.parseMessage(buffer);
    if (!msg) return;

    switch (msg.type) {
      case LLRP_MSG.GET_READER_CAPABILITIES_RESPONSE:
        this.emit('capabilities', msg);
        // Nach Capabilities: ROSpec hinzufügen und starten
        setTimeout(() => this.setupROSpec(), 500);
        break;

      case LLRP_MSG.ADD_ROSPEC_RESPONSE:
        this.emit('rospec_added', msg);
        setTimeout(() => this.enableROSpec(1), 200);
        break;

      case LLRP_MSG.ENABLE_ROSPEC_RESPONSE:
        this.emit('rospec_enabled', msg);
        setTimeout(() => this.startROSpec(1), 200);
        break;

      case LLRP_MSG.START_ROSPEC_RESPONSE:
        this.emit('rospec_started', msg);
        this.emit('ready');
        break;

      case LLRP_MSG.RO_ACCESS_REPORT:
        const tags = this.parseTagReport(msg.payload);
        if (tags.length > 0) {
          this.emit('tags', tags);
        }
        break;

      case LLRP_MSG.KEEPALIVE:
        this.sendKeepaliveAck();
        break;

      case LLRP_MSG.READER_EVENT_NOTIFICATION:
        this.emit('event', msg);
        break;
    }
  }

  // Reader Capabilities abfragen
  getReaderCapabilities() {
    // Einfache Version ohne Parameter
    this.sendMessage(LLRP_MSG.GET_READER_CAPABILITIES);
  }

  // Keepalive ACK senden
  sendKeepaliveAck() {
    this.sendMessage(LLRP_MSG.KEEPALIVE_ACK);
  }

  // ROSpec Setup (vereinfacht)
  setupROSpec() {
    // ADD_ROSPEC mit minimalem ROSpec
    // In Produktion müsste hier ein vollständiger ROSpec erstellt werden
    const rospecPayload = this.createSimpleROSpec();
    this.sendMessage(LLRP_MSG.ADD_ROSPEC, rospecPayload);
  }

  // Einfacher ROSpec (Beispiel - sollte erweitert werden)
  createSimpleROSpec() {
    // Dies ist eine stark vereinfachte Version
    // Ein vollständiger ROSpec wäre deutlich komplexer
    const payload = Buffer.alloc(20);
    // ROSpecID = 1
    payload.writeUInt32BE(1, 0);
    return payload;
  }

  // ROSpec aktivieren
  enableROSpec(rospecId) {
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(rospecId, 0);
    this.sendMessage(LLRP_MSG.ENABLE_ROSPEC, payload);
  }

  // ROSpec starten
  startROSpec(rospecId) {
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(rospecId, 0);
    this.sendMessage(LLRP_MSG.START_ROSPEC, payload);
  }

  // ROSpec stoppen
  stopROSpec(rospecId) {
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(rospecId, 0);
    this.sendMessage(LLRP_MSG.STOP_ROSPEC, payload);
  }

  // Verbindung trennen
  disconnect() {
    if (this.socket) {
      this.stopROSpec(1);
      setTimeout(() => {
        this.sendMessage(LLRP_MSG.CLOSE_CONNECTION);
        setTimeout(() => {
          if (this.socket) {
            this.socket.destroy();
            this.socket = null;
          }
        }, 500);
      }, 200);
    }
  }
}

module.exports = LLRPReader;
