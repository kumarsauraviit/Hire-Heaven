import multer from "multer";
//used for the cloud stroage 
const storage = multer.memoryStorage();

const uploadFile = multer({ storage }).single("file");

export default uploadFile;
