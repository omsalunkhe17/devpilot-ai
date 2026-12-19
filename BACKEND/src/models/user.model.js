import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const userSchema = new mongoose.Schema(
    {
        username: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },

        password: {
            type: String,
            required: function () {
                return (
                    !this.googleId &&
                    (!Array.isArray(this.authProviders) ||
                        this.authProviders.includes("local"))
                );
            },
            minlength: 6
        },

        googleId: {
            type: String,
            unique: true,
            sparse: true,
            trim: true
        },

        authProviders: {
            type: [String],
            enum: ["local", "google"],
            default: ["local"]
        },

        // Omit default so legacy documents with undefined remain allowed while new local signups explicitly set false
        isEmailVerified: {
            type: Boolean
        },

        emailVerificationToken: {
            type: String,
            default: null
        },

        emailVerificationExpires: {
            type: Date,
            default: null
        },

        resetPasswordToken: {
            type: String,
            default: null
        },

        resetPasswordExpires: {
            type: Date,
            default: null
        },

        tokenVersion: {
            type: Number,
            default: 0
        }
    },
    {
        timestamps: true
    }
);

export const hashPassword = async (plainPassword) => {
    const salt = await bcrypt.genSalt(10);
    return bcrypt.hash(plainPassword, salt);
};

userSchema.pre("save", async function () {
    if (!this.isModified("password") || !this.password) {
        return;
    }

    this.password = await hashPassword(this.password);
});

userSchema.methods.comparePassword = async function (password) {
    if (!this.password || typeof password !== "string" || !password) {
        return false;
    }

    return await bcrypt.compare(password, this.password);
};

const userModel = mongoose.model("User", userSchema);

export default userModel;
