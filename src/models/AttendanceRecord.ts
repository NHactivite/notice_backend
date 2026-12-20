/**
 * AttendanceRecord — permanent attendance record written when a student submits.
 * One record per student per session (enforced by unique index).
 */
import { Schema, model, Types, HydratedDocument } from "mongoose";

export interface IAttendanceRecord {
  sessionId: Types.ObjectId;
  token: string;
  name: string;
  studentClass: string;        // e.g. "UG", "PG", or custom user-entered value
  department: string;
  semester: number;
  rollNumber: string;
  volunteerId: string;
  submittedAt: Date;
  ipAddress?: string;
}

export type AttendanceRecordDoc = HydratedDocument<IAttendanceRecord>;

const schema = new Schema<IAttendanceRecord>(
  {
    sessionId:    { type: Schema.Types.ObjectId, ref: "AttendanceSession", required: true, index: true },
    token:        { type: String, required: true, index: true },
    name:         { type: String, required: true, trim: true },
    studentClass: { type: String, required: true, trim: true },
    department:   { type: String, required: true, trim: true },
    semester:     { type: Number, required: true, min: 1, max: 12 },
    rollNumber:   { type: String, required: true, trim: true, uppercase: true },
    volunteerId:  { type: String, required: true },
    submittedAt:  { type: Date, default: Date.now },
    ipAddress:    { type: String },
  },
  { timestamps: false }
);

// A student can attend a session only once (rollNumber + sessionId)
schema.index({ sessionId: 1, rollNumber: 1 }, { unique: true });
// A token can be used only once
schema.index({ sessionId: 1, token: 1 }, { unique: true });

export default model<IAttendanceRecord>("AttendanceRecord", schema);
