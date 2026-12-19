/**
 * Lightweight Helmet-equivalent security headers for the JSON API.
 * Deliberately avoids a restrictive CSP header that could interfere with Google OAuth
 * popups/iframes or the separately served SPA, and uses `same-origin-allow-popups`
 * so Google Identity Services popups function properly.
 */
export const securityHeaders = (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Download-Options", "noopen");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

    if (process.env.NODE_ENV === "production") {
        res.setHeader(
            "Strict-Transport-Security",
            "max-age=15552000; includeSubDomains"
        );
    }

    next();
};

export const globalErrorHandler = (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    const isProduction = process.env.NODE_ENV === "production";

    if (err?.type === "entity.parse.failed") {
        return res.status(400).json({
            message: "Invalid JSON request body"
        });
    }

    if (err?.type === "entity.too.large") {
        return res.status(413).json({
            message: "Request payload too large"
        });
    }

    const statusCode =
        Number.isInteger(err?.statusCode) &&
        err.statusCode >= 400 &&
        err.statusCode < 600
            ? err.statusCode
            : 500;

    console.error("Unhandled API error:", {
        method: req.method,
        path: req.originalUrl,
        statusCode,
        message: err?.message || "Unknown error"
    });

    if (statusCode >= 500 && isProduction) {
        return res.status(statusCode).json({
            message: "Internal server error"
        });
    }

    return res.status(statusCode).json({
        message:
            statusCode >= 500
                ? "Internal server error"
                : err?.message || "Request failed"
    });
};
