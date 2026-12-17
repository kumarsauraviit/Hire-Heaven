import axios from "axios";
import { AuthenticatedRequest } from "../middlewares/auth.js";
import getBuffer from "../utils/buffer.js";
import { pool, sql } from "../utils/db.js";
import {
  chunkAndEmbedText,
  extractTextFromUploadedFile,
  replaceJobEmbeddings,
  toPgVectorLiteral,
} from "../utils/documentProcessor.js";
import ErrorHandler from "../utils/errorHandler.js";
import { TryCatch } from "../utils/TryCatch.js";
import { applicationStatusUpdateTemplate } from "../tempelete.js";
import { publishToTopic } from "../producer.js";

export const createCompany = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;

    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "recruiter") {
      throw new ErrorHandler(
        403,
        "Forbidden: Only recruiter can create a company"
      );
    }

    const { name, description, website } = req.body;

    if (!name || !description || !website) {
      throw new ErrorHandler(400, "All the fields required");
    }

    const existingCompanies =
      await sql`SELECT company_id FROM companies WHERE name = ${name}`;

    if (existingCompanies.length > 0) {
      throw new ErrorHandler(
        409,
        `A company with the name ${name} already exists`
      );
    }

    const file = req.file;

    if (!file) {
      throw new ErrorHandler(400, "Company Logo file is required");
    }

    const fileBuffer = getBuffer(file);

    if (!fileBuffer || !fileBuffer.content) {
      throw new ErrorHandler(500, "Failed to create file buffer");
    }

    const { data } = await axios.post(
      `${process.env.UPLOAD_SERVICE}/api/utils/upload`,
      { buffer: fileBuffer.content }
    );

    const [newCompany] =
      await sql`INSERT INTO companies (name, description, website, logo, logo_public_id, recruiter_id) VALUES (${name}, ${description}, ${website}, ${data.url}, ${data.public_id}, ${req.user?.user_id}) RETURNING *`;

    res.json({
      message: "Company created successfully",
      company: newCompany,
    });
  }
);

export const deleteCompany = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;

    const { companyId } = req.params;

    const [company] =
      await sql`SELECT logo_public_id FROM companies WHERE company_id = ${companyId} AND recruiter_id = ${user?.user_id}`;

    if (!company) {
      throw new ErrorHandler(
        404,
        "Company not found or you're not authorized to delete it."
      );
    }

    await sql`DELETE FROM companies WHERE company_id = ${companyId}`;

    res.json({
      message: "Company and all associated jobs have been deleted",
    });
  }
);

/** Validates and uploads a Job Knowledge Base PDF to the upload service. */
async function uploadKnowledgeBasePdf(
  file: Express.Multer.File,
  existingPublicId?: string | null
): Promise<{ url: string; public_id: string }> {
  const isPdf =
    file.mimetype === "application/pdf" ||
    file.originalname.toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    throw new ErrorHandler(400, "Job Knowledge Base must be a PDF file");
  }

  const fileBuffer = getBuffer(file);
  if (!fileBuffer || !fileBuffer.content) {
    throw new ErrorHandler(500, "Failed to create file buffer");
  }

  const { data } = await axios.post(
    `${process.env.UPLOAD_SERVICE}/api/utils/upload`,
    {
      buffer: fileBuffer.content,
      ...(existingPublicId ? { public_id: existingPublicId } : {}),
    }
  );

  return { url: data.url, public_id: data.public_id };
}

export const createJob = TryCatch(async (req: AuthenticatedRequest, res) => {
  const user = req.user;

  if (!user) {
    throw new ErrorHandler(401, "Authentication required");
  }

  if (user.role !== "recruiter") {
    throw new ErrorHandler(
      403,
      "Forbidden: Only recruiter can create a company"
    );
  }

  const {
    title,
    description,
    salary,
    location,
    role,
    job_type,
    work_location,
    company_id,
    openings,
  } = req.body;

  if (!title || !description || !salary || !location || !role || !openings) {
    throw new ErrorHandler(400, "All the fields required");
  }

  const [company] =
    await sql`SELECT company_id FROM companies WHERE company_id = ${company_id} AND recruiter_id = ${user.user_id}`;

  if (!company) {
    throw new ErrorHandler(404, "Company not found");
  }

  let knowledgeBasePdfUrl: string | null = null;
  let knowledgeBasePdfPublicId: string | null = null;
  let preparedEmbeddings: { chunks: string[]; embeddings: number[][] } | null =
    null;

  if (req.file) {
    // 1-4: Extract readable text, split into chunks, and generate per-chunk embeddings
    const extractedText = await extractTextFromUploadedFile(req.file, ["pdf"]);
    preparedEmbeddings = await chunkAndEmbedText(extractedText);

    // Upload original PDF to existing storage service
    const uploaded = await uploadKnowledgeBasePdf(req.file);
    knowledgeBasePdfUrl = uploaded.url;
    knowledgeBasePdfPublicId = uploaded.public_id;
  }

  const client = await pool.connect();
  let newJob: any;

  try {
    await client.query("BEGIN");

    const jobResult = await client.query(
      `INSERT INTO jobs (title, description, salary, location, role, job_type, work_location, company_id, posted_by_recuriter_id, openings, knowledge_base_pdf, knowledge_base_pdf_public_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        title,
        description,
        Number(salary),
        location,
        role,
        job_type,
        work_location,
        company_id,
        user.user_id,
        Number(openings),
        knowledgeBasePdfUrl,
        knowledgeBasePdfPublicId,
      ]
    );
    newJob = jobResult.rows[0];

    // 5: Store per-chunk vector embeddings associated with jobId in pgvector
    if (preparedEmbeddings && req.file) {
      await replaceJobEmbeddings(
        client,
        newJob.job_id,
        preparedEmbeddings.chunks,
        preparedEmbeddings.embeddings,
        {
          sourceFileName: req.file.originalname,
          companyId: Number(company_id),
          title,
        }
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  res.json({
    message: "Job posted successfully",
    job: newJob,
    indexedChunks: preparedEmbeddings?.chunks.length ?? 0,
  });
});



export const updateJob = TryCatch(async (req: AuthenticatedRequest, res) => {
  const user = req.user;

  if (!user) {
    throw new ErrorHandler(401, "Authentication required");
  }

  if (user.role !== "recruiter") {
    throw new ErrorHandler(
      403,
      "Forbidden: Only recruiter can create a company"
    );
  }

  const {
    title,
    description,
    salary,
    location,
    role,
    job_type,
    work_location,
    company_id,
    openings,
    is_active,
  } = req.body;

  const [existingJob] =
    await sql`SELECT posted_by_recuriter_id, company_id, knowledge_base_pdf, knowledge_base_pdf_public_id FROM jobs WHERE job_id = ${req.params.jobId}`;

  if (!existingJob) {
    throw new ErrorHandler(404, "Job not found");
  }

  if (existingJob.posted_by_recuriter_id !== user.user_id) {
    throw new ErrorHandler(403, "Forbiden: You are not allowed");
  }

  let knowledgeBasePdfUrl: string | null =
    existingJob.knowledge_base_pdf ?? null;
  let knowledgeBasePdfPublicId: string | null =
    existingJob.knowledge_base_pdf_public_id ?? null;
  let preparedEmbeddings: { chunks: string[]; embeddings: number[][] } | null =
    null;

  if (req.file) {
    const extractedText = await extractTextFromUploadedFile(req.file, ["pdf"]);
    preparedEmbeddings = await chunkAndEmbedText(extractedText);

    const uploaded = await uploadKnowledgeBasePdf(
      req.file,
      existingJob.knowledge_base_pdf_public_id
    );
    knowledgeBasePdfUrl = uploaded.url;
    knowledgeBasePdfPublicId = uploaded.public_id;
  }

  const normalizedIsActive =
    typeof is_active === "boolean" ? is_active : is_active === "true";

  const client = await pool.connect();
  let updatedJob: any;

  try {
    await client.query("BEGIN");

    const updateResult = await client.query(
      `UPDATE jobs SET title = $1,
       description = $2,
       salary = $3,
       location = $4,
       role = $5,
       job_type = $6,
       work_location = $7,
       openings = $8,
       is_active = $9,
       knowledge_base_pdf = $10,
       knowledge_base_pdf_public_id = $11
       WHERE job_id = $12 RETURNING *`,
      [
        title,
        description,
        salary ? Number(salary) : null,
        location,
        role,
        job_type,
        work_location,
        Number(openings),
        normalizedIsActive,
        knowledgeBasePdfUrl,
        knowledgeBasePdfPublicId,
        req.params.jobId,
      ]
    );
    updatedJob = updateResult.rows[0];

    if (preparedEmbeddings && req.file) {
      await replaceJobEmbeddings(
        client,
        updatedJob.job_id,
        preparedEmbeddings.chunks,
        preparedEmbeddings.embeddings,
        {
          sourceFileName: req.file.originalname,
          companyId: existingJob.company_id,
          title,
        }
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  res.json({
    message: "Job updated successfully",
    job: updatedJob,
    indexedChunks: preparedEmbeddings?.chunks.length ?? undefined,
  });
});

export const deleteJob = TryCatch(async (req: AuthenticatedRequest, res) => {
  const user = req.user;

  if (!user) {
    throw new ErrorHandler(401, "Authentication required");
  }

  if (user.role !== "recruiter") {
    throw new ErrorHandler(403, "Forbidden: Only recruiter can delete a job");
  }

  const [existingJob] =
    await sql`SELECT job_id, posted_by_recuriter_id FROM jobs WHERE job_id = ${req.params.jobId}`;

  if (!existingJob) {
    throw new ErrorHandler(404, "Job not found");
  }

  if (existingJob.posted_by_recuriter_id !== user.user_id) {
    throw new ErrorHandler(403, "Forbidden: You are not allowed");
  }

  // ON DELETE CASCADE removes associated job_embeddings and applications
  await sql`DELETE FROM jobs WHERE job_id = ${req.params.jobId}`;

  res.json({
    message: "Job and associated embeddings deleted successfully",
  });
});

export const getAllCompany = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const companies =
      await sql`SELECT * FROM companies WHERE recruiter_id = ${req.user?.user_id}`;

    res.json(companies);
  }
);

export const getCompanyDetails = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const { id } = req.params;

    if (!id) {
      throw new ErrorHandler(400, "Company id is required");
    }

    const [companyData] = await sql`SELECT c.*, COALESCE (
     (
       SELECT json_agg(j.*) FROM jobs j WHERE j.company_id = c.company_id
      ),
      '[]'::json
    ) AS jobs
     FROM companies c WHERE c.company_id = ${id} GROUP BY c.company_id;`;

    if (!companyData) {
      throw new ErrorHandler(404, "Company not found");
    }

    res.json(companyData);
  }
);

export const getAllActiveJobs = TryCatch(async (req, res) => {
  const { title, location } = req.query as {
    title?: string;
    location?: string;
  };

  let querySting = `SELECT j.job_id, j.title, j.description, j.salary, j.location, j.job_type, j.role, j.work_location, j.knowledge_base_pdf, j.created_at, c.name AS company_name, c.logo AS company_logo, c.company_id AS company_id FROM jobs j JOIN companies c ON j.company_id = c.company_id WHERE j.is_active = true`;

  const values = [];

  let paramIndex = 1;

  if (title) {
    querySting += ` AND j.title ILIKE $${paramIndex}`;
    values.push(`%${title}%`);
    paramIndex++;
  }

  if (location) {
    querySting += ` AND j.location ILIKE $${paramIndex}`;
    values.push(`%${location}%`);
    paramIndex++;
  }

  querySting += " ORDER BY j.created_at DESC";

  const jobs = (await sql.query(querySting, values)) as any[];

  res.json(jobs);
});



export const getSingleJob = TryCatch(async (req, res) => {
  const [job] =
    await sql`SELECT * FROM jobs WHERE job_id = ${req.params.jobId}`;

  res.json(job);
});




export const getAllApplicationForJob = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;

    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "recruiter") {
      throw new ErrorHandler(403, "Forbidden: Only recruiter can access this");
    }

    const { jobId } = req.params;

    const [job] = await sql`
    SELECT posted_by_recuriter_id FROM jobs WHERE job_id = ${jobId}
    `;

    if (!job) {
      throw new ErrorHandler(404, "job not found");
    }

    if (job.posted_by_recuriter_id !== user.user_id) {
      throw new ErrorHandler(403, "Forbidden you are not allowed");
    }

    const applications =
      await sql`SELECT * FROM applications WHERE job_id = ${jobId} ORDER BY subscribed DESC, applied_at ASC`;

    res.json(applications);
  }
);




export const updateApplication = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;

    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "recruiter") {
      throw new ErrorHandler(403, "Forbidden: Only recruiter can access this");
    }

    const { id } = req.params;

    const [application] =
      await sql`SELECT * FROM applications WHERE application_id = ${id}`;

    if (!application) {
      throw new ErrorHandler(404, "Application not found");
    }

    const [job] =
      await sql`SELECT posted_by_recuriter_id, title FROM jobs WHERE job_id = ${application.job_id}`;

    if (!job) {
      throw new ErrorHandler(404, "no job with this id");
    }

    if (job.posted_by_recuriter_id !== user.user_id) {
      throw new ErrorHandler(403, "Forbidden you are not allowed");
    }

    const [updatedApplication] =
      await sql`UPDATE applications SET status = ${req.body.status} WHERE application_id = ${id} RETURNING *`;

    const message = {
      to: application.applicant_email,
      subject: "Application Update - Job portal",
      html: applicationStatusUpdateTemplate(job.title),
    };

    publishToTopic("send-mail", message).catch((error) => {
      console.error("Failed to publish message to kafka", error);
    });

    res.json({
      message: "Application updated",
      job,
      updatedApplication,
    });
  }
);

export const recommendJobs = TryCatch(
  async (req: AuthenticatedRequest, res) => {
    const user = req.user;

    if (!user) {
      throw new ErrorHandler(401, "Authentication required");
    }

    if (user.role !== "jobseeker") {
      throw new ErrorHandler(
        403,
        "Forbidden: Only job seekers can access job recommendations"
      );
    }

    const file = req.file;
    if (!file) {
      throw new ErrorHandler(400, "Resume file (PDF or DOCX) is required");
    }

    // 1-4: Extract text from resume (PDF/DOCX), chunk, and embed using the same Gemini model
    const resumeText = await extractTextFromUploadedFile(file, ["pdf", "docx"]);
    const { embeddings } = await chunkAndEmbedText(resumeText);

    const vectorLiterals = embeddings.map(toPgVectorLiteral);

    // 5-7: Vector similarity search on active jobs, group by job_id, aggregate & rank top 10
    const recommendations = await sql.query(
      `WITH resume_vectors AS (
         SELECT unnest($1::text[])::vector AS vec
       ),
       chunk_scores AS (
         SELECT
           je.job_id,
           je.embedding_id,
           MAX(GREATEST(0, 1 - (je.embedding <=> rv.vec))) AS best_sim
         FROM job_embeddings je
         JOIN jobs j ON j.job_id = je.job_id
         CROSS JOIN resume_vectors rv
         WHERE j.is_active = true
         GROUP BY je.job_id, je.embedding_id
       ),
       ranked_jobs AS (
         SELECT
           cs.job_id,
           AVG(cs.best_sim) FILTER (WHERE cs.rn <= 5) AS top_avg_sim,
           MAX(cs.best_sim) AS max_sim,
           COUNT(*) FILTER (WHERE cs.best_sim >= 0.45)::int AS matched_chunks
         FROM (
           SELECT
             job_id,
             best_sim,
             ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY best_sim DESC) AS rn
           FROM chunk_scores
         ) cs
         GROUP BY cs.job_id
       )
       SELECT
         j.job_id,
         j.title,
         j.description,
         j.salary,
         j.location,
         j.job_type,
         j.openings,
         j.role,
         j.work_location,
         j.company_id,
         j.posted_by_recuriter_id,
         j.knowledge_base_pdf,
         j.created_at,
         j.is_active,
         c.name AS company_name,
         c.logo AS company_logo,
         ROUND((0.7 * rj.top_avg_sim + 0.3 * rj.max_sim)::numeric, 4)::float8 AS similarity_score,
         rj.matched_chunks
       FROM ranked_jobs rj
       JOIN jobs j ON j.job_id = rj.job_id
       JOIN companies c ON c.company_id = j.company_id
       WHERE j.is_active = true
       ORDER BY similarity_score DESC, rj.max_sim DESC
       LIMIT 10`,
      [vectorLiterals]
    );

    res.json({
      message:
        recommendations.length > 0
          ? "Top relevant jobs retrieved successfully"
          : "No active jobs with Knowledge Base embeddings found yet",
      recommendations,
    });
  }
);
