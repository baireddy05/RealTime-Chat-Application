// Read-only audit: checks for case-insensitive duplicate emails or usernames
// before adding collation unique indexes to User.model.js.
import dotenv from "dotenv";
import mongoose from "mongoose";
import User from "../src/models/User.model.js";

dotenv.config();

if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is required");
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI, { readPreference: "secondaryPreferred" });
try {
  const findDupes = async (field) =>
    User.aggregate([
      { $project: { key: { $toLower: `$${field}` } } },
      { $group: { _id: "$key", count: { $sum: 1 }, ids: { $push: "$_id" } } },
      { $match: { count: { $gt: 1 } } },
      { $project: { count: 1, ids: 1, _id: 0 } },
    ]);

  const [emailDupes, usernameDupes] = await Promise.all([findDupes("email"), findDupes("username")]);
  console.log(
    JSON.stringify(
      {
        emailDuplicateGroups: emailDupes.length,
        usernameDuplicateGroups: usernameDupes.length,
        emailDupes,
        usernameDupes,
      },
      null,
      2
    )
  );
} finally {
  await mongoose.disconnect();
}
