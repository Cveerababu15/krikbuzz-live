import mongoose from 'mongoose';

const USER_ROLES = ['fan', 'admin'];

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      maxlength: [50, 'Name must be at most 50 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    // select: false keeps the hash out of every query unless it is requested
    // explicitly with .select('+passwordHash'), which only login does.
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: 'fan',
    },
  },
  {
    timestamps: true,
    toJSON: {
      // Second safety net on top of select: false: the hash is removed from
      // every user sent with res.json.
      transform(document, returnedObject) {
        returnedObject.id = returnedObject._id.toString();
        delete returnedObject._id;
        delete returnedObject.__v;
        delete returnedObject.passwordHash;
        return returnedObject;
      },
    },
  }
);

export const User = mongoose.model('User', userSchema);
