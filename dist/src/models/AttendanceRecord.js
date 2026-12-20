"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * AttendanceRecord — permanent attendance record written when a student submits.
 * One record per student per session (enforced by unique index).
 */
const mongoose_1 = require("mongoose");
const schema = new mongoose_1.Schema({
    sessionId: { type: mongoose_1.Schema.Types.ObjectId, ref: "AttendanceSession", required: true, index: true },
    token: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    studentClass: { type: String, required: true, trim: true },
    department: { type: String, required: true, trim: true },
    semester: { type: Number, required: true, min: 1, max: 12 },
    rollNumber: { type: String, required: true, trim: true, uppercase: true },
    volunteerId: { type: String, required: true },
    submittedAt: { type: Date, default: Date.now },
    ipAddress: { type: String },
}, { timestamps: false });
// A student can attend a session only once (rollNumber + sessionId)
schema.index({ sessionId: 1, rollNumber: 1 }, { unique: true });
// A token can be used only once
schema.index({ sessionId: 1, token: 1 }, { unique: true });
exports.default = (0, mongoose_1.model)("AttendanceRecord", schema);
