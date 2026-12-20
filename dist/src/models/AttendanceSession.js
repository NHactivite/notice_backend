"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * AttendanceSession — one "event" in the QR attendance system.
 */
const mongoose_1 = require("mongoose");
const volunteerEntrySchema = new mongoose_1.Schema({
    userId: { type: String, required: true },
    email: { type: String, required: true },
    name: { type: String },
    addedAt: { type: Date, default: () => new Date() },
}, { _id: false });
const schema = new mongoose_1.Schema({
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String },
    eventId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Event", index: true },
    status: { type: String, enum: ["open", "closed"], default: "open", index: true },
    totalGenerated: { type: Number, default: 0 },
    createdBy: { type: String, required: true, index: true },
    closedAt: { type: Date },
    volunteers: { type: [volunteerEntrySchema], default: [] },
}, { timestamps: true });
exports.default = (0, mongoose_1.model)("AttendanceSession", schema);
