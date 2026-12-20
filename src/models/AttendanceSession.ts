/**
 * AttendanceSession — one "event" in the QR attendance system.
 */
import { Schema, model, Types, HydratedDocument } from "mongoose";

export type SessionStatus = "open" | "closed";

export interface IVolunteerEntry {
  userId: string;      // Clerk userId
  email: string;
  name?: string;
  addedAt: Date;
}

export interface IAttendanceSession {
  title: string;
  description?: string;
  eventId?: Types.ObjectId;
  status: SessionStatus;
  totalGenerated: number;
  createdBy: string;         // Clerk userId
  closedAt?: Date;
  volunteers: IVolunteerEntry[];  // allowed volunteer list
}

export type AttendanceSessionDoc = HydratedDocument<IAttendanceSession>;

const volunteerEntrySchema = new Schema<IVolunteerEntry>(
  {
    userId:  { type: String, required: true },
    email:   { type: String, required: true },
    name:    { type: String },
    addedAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const schema = new Schema<IAttendanceSession>(
  {
    title:          { type: String, required: true, trim: true, maxlength: 200 },
    description:    { type: String },
    eventId:        { type: Schema.Types.ObjectId, ref: "Event", index: true },
    status:         { type: String, enum: ["open", "closed"], default: "open", index: true },
    totalGenerated: { type: Number, default: 0 },
    createdBy:      { type: String, required: true, index: true },
    closedAt:       { type: Date },
    volunteers:     { type: [volunteerEntrySchema], default: [] },
  },
  { timestamps: true }
);

export default model<IAttendanceSession>("AttendanceSession", schema);
