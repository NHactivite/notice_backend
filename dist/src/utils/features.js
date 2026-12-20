"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectDB = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const connectDB = async (uri) => {
    if (!uri) {
        throw new Error("MONGO_URI environment variable is missing");
    }
    const connection = await mongoose_1.default.connect(uri, {
        dbName: "IICSibsagar",
        serverSelectionTimeoutMS: 10000,
    });
    console.log(`Database connected: ${connection.connection.host}`);
};
exports.connectDB = connectDB;
