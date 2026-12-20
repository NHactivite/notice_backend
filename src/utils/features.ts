
import mongoose from "mongoose";

export const connectDB = async (uri: string): Promise<void> => {
    if (!uri) {
        throw new Error("MONGO_URI environment variable is missing");
    }

    const connection = await mongoose.connect(uri, {
        dbName: "Notice",
        serverSelectionTimeoutMS: 10000,
    });

    console.log(`Database connected: ${connection.connection.host}`);
};
