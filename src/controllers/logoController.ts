import Logo from "../models/Logo";
import { uploadFlatFiles, deleteMedia } from "../utils/cloudinary";
import { asyncHandler, ApiError } from "../utils/helpers";
import { noStore } from "../utils/cache";

// GET /api/logos  (admin)
export const listLogos = asyncHandler(async (_req, res) => {
  const data = await Logo.find().sort({ createdAt: -1 });
  noStore(res);
  res.json({ success: true, data });
});

// POST /api/logos  (admin, multipart: name + logo)
export const createLogo = asyncHandler(async (req, res) => {
  const name = String(req.body.name ?? "").trim();
  const file = (req.files as { logo?: Express.Multer.File[] } | undefined)?.logo?.[0];
  if (!name) throw new ApiError(400, "Name is required");
  if (!file) throw new ApiError(400, "Choose a logo image (PNG, JPG or WEBP)");
  if (file.size > 3 * 1024 * 1024) throw new ApiError(400, "Logo must be under 3 MB");
  if ((await Logo.countDocuments()) >= 30) throw new ApiError(400, "Logo limit reached. Delete an old one first.");

  const [m] = await uploadFlatFiles([file], "iic/logos");
  try {
    const logo = await Logo.create({
      name, url: m.url, publicId: m.publicId, format: m.format,
      bytes: m.bytes, width: m.width, height: m.height, createdBy: req.user?.id,
    });
    res.status(201).json({ success: true, data: logo });
  } catch (err) {
    await deleteMedia([m]); // no orphan file in Cloudinary
    throw err;
  }
});

// DELETE /api/logos/:id  (admin)
export const deleteLogo = asyncHandler(async (req, res) => {
  const logo = await Logo.findByIdAndDelete(req.params.id);
  if (!logo) throw new ApiError(404, "Logo not found");
  await deleteMedia([{ url: logo.url, publicId: logo.publicId, resourceType: "image" }]);
  res.json({ success: true, message: "Logo deleted" });
});