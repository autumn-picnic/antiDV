import { buildProtectionOrder, buildAdmonishmentLetter } from '../../docs-toolkit/legal-documents'
import { NextRequest, NextResponse } from 'next/server'
import {
    Document,
    Packer,
    Paragraph,
    TextRun,
    AlignmentType,
    HeadingLevel,
} from 'docx'

interface GenerateDocBody {
    templateId: string
    fields: Record<string, string>
}

function buildPoliceReportAid(f: Record<string, string>): Document {
    return new Document({
        sections: [{
            properties: {},
            children: [
                new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { after: 400 },
                    children: [new TextRun({ text: '报警笔录辅助——信息整理', bold: true, size: 36, font: 'SimSun' })],
                }),
                new Paragraph({
                    spacing: { after: 100 },
                    children: [new TextRun({ text: '（本文档帮助您在报案前整理关键信息，携带此文档到派出所可提高报案效率）', size: 22, font: 'SimSun', italics: true })],
                }),
                new Paragraph({
                    heading: HeadingLevel.HEADING_2,
                    spacing: { before: 300, after: 200 },
                    children: [new TextRun({ text: '一、报案人信息', bold: true, size: 28, font: 'SimSun' })],
                }),
                new Paragraph({ children: [new TextRun({ text: `姓名：${f.reporterName || ''}`, size: 24, font: 'SimSun' })] }),
                new Paragraph({ children: [new TextRun({ text: `联系电话：${f.reporterPhone || ''}`, size: 24, font: 'SimSun' })] }),
                new Paragraph({
                    spacing: { after: 200 },
                    children: [new TextRun({ text: `家庭住址：${f.reporterAddress || ''}`, size: 24, font: 'SimSun' })],
                }),
                new Paragraph({
                    heading: HeadingLevel.HEADING_2,
                    spacing: { before: 300, after: 200 },
                    children: [new TextRun({ text: '二、施暴者信息', bold: true, size: 28, font: 'SimSun' })],
                }),
                new Paragraph({ children: [new TextRun({ text: `姓名：${f.suspectName || ''}`, size: 24, font: 'SimSun' })] }),
                new Paragraph({
                    spacing: { after: 200 },
                    children: [new TextRun({ text: `与报案人关系：${f.suspectRelation || ''}`, size: 24, font: 'SimSun' })],
                }),
                new Paragraph({
                    heading: HeadingLevel.HEADING_2,
                    spacing: { before: 300, after: 200 },
                    children: [new TextRun({ text: '三、事件详情', bold: true, size: 28, font: 'SimSun' })],
                }),
                new Paragraph({ children: [new TextRun({ text: `发生时间：${f.incidentTime || ''}`, size: 24, font: 'SimSun' })] }),
                new Paragraph({ children: [new TextRun({ text: `发生地点：${f.incidentLocation || ''}`, size: 24, font: 'SimSun' })] }),
                new Paragraph({
                    spacing: { after: 200 },
                    children: [new TextRun({ text: `详细经过：`, size: 24, font: 'SimSun' })],
                }),
                new Paragraph({
                    spacing: { after: 200 },
                    children: [new TextRun({ text: f.incidentDetail || '（请补充）', size: 24, font: 'SimSun' })],
                }),
                ...(f.injuries ? [
                    new Paragraph({
                        heading: HeadingLevel.HEADING_2,
                        spacing: { before: 300, after: 200 },
                        children: [new TextRun({ text: '四、受伤情况', bold: true, size: 28, font: 'SimSun' })],
                    }),
                    new Paragraph({
                        spacing: { after: 200 },
                        children: [new TextRun({ text: f.injuries, size: 24, font: 'SimSun' })],
                    }),
                ] : []),
                ...(f.witnesses ? [
                    new Paragraph({
                        heading: HeadingLevel.HEADING_2,
                        spacing: { before: 300, after: 200 },
                        children: [new TextRun({ text: '五、目击者', bold: true, size: 28, font: 'SimSun' })],
                    }),
                    new Paragraph({
                        spacing: { after: 200 },
                        children: [new TextRun({ text: f.witnesses, size: 24, font: 'SimSun' })],
                    }),
                ] : []),
                ...(f.previousIncidents ? [
                    new Paragraph({
                        heading: HeadingLevel.HEADING_2,
                        spacing: { before: 300, after: 200 },
                        children: [new TextRun({ text: '六、既往暴力经历', bold: true, size: 28, font: 'SimSun' })],
                    }),
                    new Paragraph({
                        spacing: { after: 200 },
                        children: [new TextRun({ text: f.previousIncidents, size: 24, font: 'SimSun' })],
                    }),
                ] : []),
            ],
        }],
    })
}

export async function POST(req: NextRequest) {
    try {
        const body: GenerateDocBody = await req.json()
        const { templateId, fields } = body

        if (!templateId || !fields) {
            return NextResponse.json({ error: '缺少必要参数' }, { status: 400 })
        }

        let doc: Document
        switch (templateId) {
            case 'protection-order':
                doc = buildProtectionOrder(fields)
                break
            case 'admonishment-letter':
                doc = buildAdmonishmentLetter(fields)
                break
            case 'police-report-aid':
                doc = buildPoliceReportAid(fields)
                break
            default:
                return NextResponse.json({ error: '未知模板' }, { status: 400 })
        }

        const buffer = await Packer.toBuffer(doc)

        return new NextResponse(new Uint8Array(buffer), {
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'Content-Disposition': `attachment; filename="${encodeURIComponent(templateId)}.docx"`,
            },
        })
    } catch {
        return NextResponse.json({ error: '生成文档时出错' }, { status: 500 })
    }
}
