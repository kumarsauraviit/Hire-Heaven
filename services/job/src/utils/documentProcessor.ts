import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import mammoth from "mammoth";
import { PoolClient } from "pg";
import { PDFParse } from "pdf-parse";
import ErrorHandler from "./errorHandler.js";

export const EMBEDDING_MODEL =
  process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 768;

const textSplitter = new RecursiveCharacterTextSplitter({
  chunkSize: 800,
  chunkOverlap: 150,
});

function getEmbeddingsClient(): GoogleGenerativeAIEmbeddings {
  const apiKey = (
    process.env.API_KEY_GEMINI || process.env.GOOGLE_API_KEY
  )?.trim();

  if (!apiKey) {
    throw new ErrorHandler(
      503,
      "API_KEY_GEMINI is not configured in services/job/.env. Please add a valid Gemini API key."
    );
  }

  return new GoogleGenerativeAIEmbeddings({
    apiKey,
    model: EMBEDDING_MODEL,
    outputDimensionality: EMBEDDING_DIMENSIONS,
  });
}

/** Extracts readable text from an uploaded PDF or DOCX Multer file buffer. */
export async function extractTextFromUploadedFile(
  file: Express.Multer.File,
  allowedFormats: Array<"pdf" | "docx">
): Promise<string> {
  const fileName = file.originalname.toLowerCase();
  const mime = file.mimetype.toLowerCase();

  const isPdf = mime === "application/pdf" || fileName.endsWith(".pdf");
  const isDocx =
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    fileName.endsWith(".docx");

  if (isPdf && allowedFormats.includes("pdf")) {
    const parser = new PDFParse({ data: file.buffer });
    try {
      const result = await parser.getText();
      const cleanedText = result.text.replace(/\s+/g, " ").trim();
      if (!cleanedText) {
        throw new ErrorHandler(
          400,
          "No readable text could be extracted from the uploaded PDF."
        );
      }
      return cleanedText;
    } finally {
      await parser.destroy();
    }
  }

  if (isDocx && allowedFormats.includes("docx")) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    const cleanedText = result.value.replace(/\s+/g, " ").trim();
    if (!cleanedText) {
      throw new ErrorHandler(
        400,
        "No readable text could be extracted from the uploaded DOCX file."
      );
    }
    return cleanedText;
  }

  const supportedLabel = allowedFormats
    .map((f) => f.toUpperCase())
    .join(" or ");
  throw new ErrorHandler(
    400,
    `Unsupported file format. Please upload a ${supportedLabel} file.`
  );
}

/** Splits extracted document text into overlapping chunks and embeds each chunk separately. */
export async function chunkAndEmbedText(
  text: string
): Promise<{ chunks: string[]; embeddings: number[][] }> {
  const rawChunks = await textSplitter.splitText(text);
  const chunks = rawChunks.map((c) => c.trim()).filter(Boolean);

  if (chunks.length === 0) {
    throw new ErrorHandler(400, "Document produced no valid text chunks.");
  }

  const embeddingsClient = getEmbeddingsClient();
  let embeddings: number[][];
  try {
    embeddings = await embeddingsClient.embedDocuments(chunks);
  } catch (error: any) {
    throw new ErrorHandler(
      502,
      `Failed to generate Gemini embeddings: ${error?.message || "Unknown embedding error"}`
    );
  }

  if (embeddings.length !== chunks.length) {
    throw new ErrorHandler(
      500,
      "Mismatch between text chunk count and generated embedding count."
    );
  }

  const invalidVectorIndex = embeddings.findIndex(
    (vec) => !Array.isArray(vec) || vec.length === 0
  );

  if (invalidVectorIndex !== -1) {
    // @langchain/google-genai's embedDocuments uses Promise.allSettled and returns []
    // on API failures; probe embedQuery on the first chunk to surface the real API error.
    try {
      const probe = await embeddingsClient.embedQuery(chunks[invalidVectorIndex]);
      if (!Array.isArray(probe) || probe.length === 0) {
        throw new Error("Embedding model returned an empty vector.");
      }
      embeddings[invalidVectorIndex] = probe;
    } catch (probeError: any) {
      throw new ErrorHandler(
        502,
        `Failed to generate Gemini embeddings (check API_KEY_GEMINI in services/job/.env): ${probeError?.message || "Unknown embedding error"}`
      );
    }

    if (embeddings.some((vec) => !Array.isArray(vec) || vec.length === 0)) {
      throw new ErrorHandler(
        502,
        "Gemini embeddings returned empty vectors. Check API_KEY_GEMINI and quota in services/job/.env."
      );
    }
  }

  return { chunks, embeddings };
}

/** Formats a numeric embedding array into a pgvector literal string. */
export function toPgVectorLiteral(vector: number[]): string {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new ErrorHandler(
      500,
      "Cannot store empty embedding vector in pgvector."
    );
  }
  return `[${vector.join(",")}]`;
}

/** Replaces all stored vector chunks for a job inside an active PostgreSQL transaction. */
export async function replaceJobEmbeddings(
  client: PoolClient,
  jobId: number,
  chunks: string[],
  embeddings: number[][],
  metadataBase: Record<string, unknown>
): Promise<void> {
  await client.query(`DELETE FROM job_embeddings WHERE job_id = $1`, [jobId]);

  for (let i = 0; i < chunks.length; i++) {
    const metadata = {
      ...metadataBase,
      jobId,
      chunkIndex: i,
      totalChunks: chunks.length,
      embeddingModel: EMBEDDING_MODEL,
    };

    await client.query(
      `INSERT INTO job_embeddings (job_id, chunk_text, embedding, metadata)
       VALUES ($1, $2, $3::vector, $4::jsonb)`,
      [
        jobId,
        chunks[i],
        toPgVectorLiteral(embeddings[i]),
        JSON.stringify(metadata),
      ]
    );
  }
}
