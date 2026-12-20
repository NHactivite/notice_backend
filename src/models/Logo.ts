import { Schema, model } from "mongoose";

export interface ILogo {
  name: string;
  url: string;
  publicId: string;
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  createdBy?: string;
}

const logoSchema = new Schema<ILogo>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    format: String,
    bytes: Number,
    width: Number,
    height: Number,
    createdBy: String,
  },
  { timestamps: true }
);

export default model<ILogo>("Logo", logoSchema);