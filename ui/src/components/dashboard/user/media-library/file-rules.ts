import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_BYTES } from "../create-post/post-rules";

export { MAX_UPLOAD_BYTES };
export const LIBRARY_MIME_TYPES = [...ACCEPT_ATTRIBUTE.split(","), "application/pdf",
    "audio/mpeg",
    "audio/mp4",
    "audio/wav",
    "audio/x-wav",
    "audio/ogg",
    "text/plain",
    "text/csv",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/zip",
];
export const LIBRARY_ACCEPT = LIBRARY_MIME_TYPES.join(",");
