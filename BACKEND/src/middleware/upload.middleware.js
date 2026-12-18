import multer from "multer";

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_BULK_FILES = 5;

const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: MAX_BULK_FILES
    },
    fileFilter: (req, file, cb) => {
        const isPdfMime = file.mimetype === "application/pdf";
        const hasPdfExt =
            typeof file.originalname === "string" &&
            file.originalname.toLowerCase().endsWith(".pdf");

        if (!isPdfMime && !hasPdfExt) {
            return cb(new Error("Only PDF files are allowed"));
        }

        cb(null, true);
    }
});

export const handleUploadMiddleware = (multerHandler) => {
    return (req, res, next) => {
        multerHandler(req, res, (error) => {
            if (!error) {
                return next();
            }

            if (error instanceof multer.MulterError) {
                if (error.code === "LIMIT_FILE_SIZE") {
                    return res.status(400).json({
                        message: "File size exceeds the 5 MB limit"
                    });
                }

                if (error.code === "LIMIT_FILE_COUNT") {
                    return res.status(400).json({
                        message: `You can upload at most ${MAX_BULK_FILES} PDFs at a time`
                    });
                }

                return res.status(400).json({
                    message: error.message || "Invalid file upload"
                });
            }

            return res.status(400).json({
                message: error.message || "Only PDF files are allowed"
            });
        });
    };
};

export default upload;
