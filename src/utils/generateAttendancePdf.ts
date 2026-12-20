/**
 * generateAttendancePdf.ts
 * Streams a formatted attendance report as PDF into a Node.js Response.
 */
import PDFDocument from "pdfkit";
import type { Response } from "express";

export interface PdfRecord {
  name: string;
  studentClass: string;
  rollNumber: string;
  department: string;
  semester: number;
  submittedAt: string | Date;
}

export interface PdfSessionInfo {
  title: string;
  description?: string;
  createdAt: string | Date;
  status: "open" | "closed";
  totalGenerated: number;
}

const GOLD      = "#D4AF37";
const DARK      = "#1a1d26";
const LIGHT_GREY = "#f5f5f5";
const MID_GREY  = "#888888";

function formatDate(d: string | Date) {
  return new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function generateAttendancePdf(
  res: Response,
  session: PdfSessionInfo,
  records: PdfRecord[]
): void {
  // Landscape for more columns
  const doc = new PDFDocument({ margin: 40, size: "A4", layout: "landscape" });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="attendance-${Date.now()}.pdf"`
  );
  doc.pipe(res);

  const pageW   = doc.page.width;   // 841 landscape
  const margin  = 40;
  const contentW = pageW - margin * 2;

  // ── Header bar ────────────────────────────────────────────────────────────
  doc.rect(0, 0, pageW, 80).fill(DARK);

  doc
    .fillColor(GOLD).fontSize(18).font("Helvetica-Bold")
    .text("Sibsagar University — RDC & IIC", margin, 18, { width: contentW });

  doc
    .fillColor("#ffffff").fontSize(9).font("Helvetica")
    .text("Attendance Report", margin, 42, { width: contentW });

  // ── Session info ──────────────────────────────────────────────────────────
  const infoTop = 95;
  doc
    .fillColor(DARK).fontSize(15).font("Helvetica-Bold")
    .text(session.title, margin, infoTop, { width: contentW });

  let y = infoTop + 22;

  if (session.description) {
    doc.fillColor(MID_GREY).fontSize(9).font("Helvetica")
      .text(session.description, margin, y, { width: contentW });
    y += 14;
  }

  doc.fillColor(MID_GREY).fontSize(8).font("Helvetica")
    .text(
      `Created: ${formatDate(session.createdAt)}   |   Status: ${session.status.toUpperCase()}   |   QR Tokens Generated: ${session.totalGenerated}`,
      margin, y, { width: contentW }
    );

  y += 18;

  // ── Summary cards ─────────────────────────────────────────────────────────
  const cardH = 38;
  const cardW = (contentW - 15) / 2;

  doc.rect(margin, y, cardW, cardH).fillAndStroke("#eaf9f1", "#c3e6d4");
  doc.fillColor("#1a7a4a").fontSize(20).font("Helvetica-Bold")
    .text(String(records.length), margin + 10, y + 4, { width: cardW - 20 });
  doc.fillColor("#2a9d60").fontSize(8).font("Helvetica")
    .text("Total Present", margin + 10, y + 26, { width: cardW - 20 });

  doc.rect(margin + cardW + 15, y, cardW, cardH).fillAndStroke("#fff8e7", "#f0d78a");
  doc.fillColor("#7a5a00").fontSize(20).font("Helvetica-Bold")
    .text(String(session.totalGenerated), margin + cardW + 25, y + 4, { width: cardW - 20 });
  doc.fillColor("#9a7a00").fontSize(8).font("Helvetica")
    .text("QR Tokens Generated", margin + cardW + 25, y + 26, { width: cardW - 20 });

  y += cardH + 20;

  // ── Column layout (landscape: 761 usable) ─────────────────────────────────
  // No | Name | Class | Roll No | Department | Sem | Submitted
  const cols = {
    no:   { x: margin,       w: 32  },
    name: { x: margin + 32,  w: 130 },
    cls:  { x: margin + 162, w: 55  },
    roll: { x: margin + 217, w: 110 },
    dept: { x: margin + 327, w: 185 },
    sem:  { x: margin + 512, w: 42  },
    time: { x: margin + 554, w: 207 },
  };

  // ── Table header ──────────────────────────────────────────────────────────
  const rowH = 20;
  doc.rect(margin, y, contentW, 22).fill(DARK);
  doc.fillColor("#ffffff").fontSize(8).font("Helvetica-Bold");
  doc.text("No.",        cols.no.x + 3,   y + 7, { width: cols.no.w });
  doc.text("Name",       cols.name.x + 3, y + 7, { width: cols.name.w });
  doc.text("Class",      cols.cls.x + 3,  y + 7, { width: cols.cls.w });
  doc.text("Roll Number",cols.roll.x + 3, y + 7, { width: cols.roll.w });
  doc.text("Department", cols.dept.x + 3, y + 7, { width: cols.dept.w });
  doc.text("Sem",        cols.sem.x + 3,  y + 7, { width: cols.sem.w });
  doc.text("Submitted",  cols.time.x + 3, y + 7, { width: cols.time.w });
  y += 22;

  // ── Table rows ────────────────────────────────────────────────────────────
  records.forEach((r, i) => {
    if (y + rowH > doc.page.height - 50) {
      doc.addPage();
      y = 40;
      // Repeat header
      doc.rect(margin, y, contentW, 22).fill(DARK);
      doc.fillColor("#ffffff").fontSize(8).font("Helvetica-Bold");
      doc.text("No.",        cols.no.x + 3,   y + 7, { width: cols.no.w });
      doc.text("Name",       cols.name.x + 3, y + 7, { width: cols.name.w });
      doc.text("Class",      cols.cls.x + 3,  y + 7, { width: cols.cls.w });
      doc.text("Roll Number",cols.roll.x + 3, y + 7, { width: cols.roll.w });
      doc.text("Department", cols.dept.x + 3, y + 7, { width: cols.dept.w });
      doc.text("Sem",        cols.sem.x + 3,  y + 7, { width: cols.sem.w });
      doc.text("Submitted",  cols.time.x + 3, y + 7, { width: cols.time.w });
      y += 22;
    }

    const bg = i % 2 === 0 ? "#ffffff" : LIGHT_GREY;
    doc.rect(margin, y, contentW, rowH).fill(bg);

    doc.fillColor("#222222").fontSize(8).font("Helvetica");
    doc.text(String(i + 1),              cols.no.x + 3,   y + 6, { width: cols.no.w });
    doc.text(r.name,                     cols.name.x + 3, y + 6, { width: cols.name.w,  ellipsis: true });
    doc.text(r.studentClass,             cols.cls.x + 3,  y + 6, { width: cols.cls.w,   ellipsis: true });
    doc.text(r.rollNumber,               cols.roll.x + 3, y + 6, { width: cols.roll.w,  ellipsis: true });
    doc.text(r.department,               cols.dept.x + 3, y + 6, { width: cols.dept.w,  ellipsis: true });
    doc.text(String(r.semester),         cols.sem.x + 3,  y + 6, { width: cols.sem.w });
    doc.text(formatDate(r.submittedAt),  cols.time.x + 3, y + 6, { width: cols.time.w });

    y += rowH;
  });

  // Bottom border
  doc.rect(margin, y, contentW, 1).fill("#cccccc");
  y += 10;

  // ── Footer ────────────────────────────────────────────────────────────────
  doc.fillColor(MID_GREY).fontSize(7).font("Helvetica")
    .text(
      `Generated on ${formatDate(new Date())}  •  Sibsagar University — RDC & IIC`,
      margin, y, { width: contentW, align: "center" }
    );

  doc.end();
}
