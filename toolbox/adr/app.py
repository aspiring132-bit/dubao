import io
import json
import re
import sys
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

PACKAGE_DESCRIPTION = "1 fibreboard box"
ADR_TABLE = json.loads(Path(__file__).with_name("adr-table-2025.json").read_text(encoding="utf-8"))
ADR_FIELDS = {
    "label": "Gefahrzettel",
    "category": "Beförderungskategorie",
    "tunnelCode": "Tunnelcode",
    "packingGroup": "Verpackungsgruppe: Anwendbarkeit prüfen",
}


def with_adr_reference(item):
    number = re.fullmatch(r"(?:UN\s*)?([0-9]{4})", str(item.get("un") or "").strip(), re.I)
    if not number:
        return item
    code = number[1]
    classification = str(item.get("classificationCode") or "").strip().upper()
    if code in ADR_TABLE["requiresClassificationCode"] and not classification:
        return item
    known = {"class": str(item.get("class") or "").strip(), "classificationCode": classification,
             "packingGroup": str(item.get("packingGroup") or "").strip().upper()}
    rows = [dict(zip(ADR_TABLE["columns"], values)) for values in ADR_TABLE["entries"].get(code, [])]
    matches = [row for row in rows if all(not value or row[field] == value for field, value in known.items())]
    additions = {}
    for field in ADR_FIELDS:
        values = {row[field] for row in matches}
        if not item.get(field) and len(values) == 1:
            additions[field] = values.pop()
    return item | additions


def nonnegative_decimal(value):
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        return None
    return amount if amount.is_finite() and amount >= 0 else None


def points(master):
    flag = master.get("exemptFlag")
    if flag in (1, "1"):
        return Decimal(0)
    if flag not in (0, "0"):
        return None
    value = master.get("adrScore")
    if value is None or value == "":
        return None
    return nonnegative_decimal(value)


def group_goods(items, masters):
    groups = {}
    missing = set()
    for item in items:
        master = masters.get(item["fg"])
        if not master:
            missing.add(f'{item["fg"]}: Gefahrgut-Stammdaten fehlen')
            continue
        flag = master.get("dangerousGoodsFlag")
        if flag in (0, "0"):
            continue
        master = with_adr_reference(master)
        # Preserve different descriptions or exemptions under one UN number.
        fields = ("un", "psn", "class", "label", "packingGroup", "tunnelCode", "category")
        exemption = {"0": 0, "1": 1}.get(str(master.get("exemptFlag")))
        key = (*[master.get(field) for field in fields], exemption)
        group = groups.setdefault(key, dict(zip(fields, key[:-1]))
                                  | {"exemptFlag": exemption}
                                  | {"qty": 0, "netKg": Decimal(0), "score": Decimal(0)})
        if flag not in (1, "1"):
            missing.add(f'{item["fg"]}: Gefahrgutstatus ungeklärt')
        quantity = int(item["qty"])
        group["qty"] += quantity
        net_kg = nonnegative_decimal(master.get("netKg"))
        if net_kg is None:
            group["netKg"] = None
        elif group["netKg"] is not None:
            group["netKg"] += net_kg * quantity
        score = points(master)
        if score is None:
            group["score"] = None
        elif group["score"] is not None:
            group["score"] += score * quantity
        for field, label in {
            "un": "UN-Nummer", "psn": "Benennung", "label": "Gefahrzettel",
            "tunnelCode": "Tunnelcode", "category": "Beförderungskategorie",
        }.items():
            if not master.get(field):
                missing.add(label)
        if not master.get("packingGroup"):
            missing.add(ADR_FIELDS["packingGroup"])
        if group["netKg"] is None:
            missing.add("Nettogewicht")
        if group["score"] is None:
            missing.add("Punkte bzw. Freistellung")
    return sorted(groups.values(), key=lambda row: (row["un"] or "", str(row["exemptFlag"]))), sorted(missing)


def display_number(value):
    if value in (None, ""):
        return "–"
    amount = Decimal(value)
    return format(amount, f".{max(2, -amount.as_tuple().exponent)}f").replace(".", ",")


def make_pdf(model):
    truck = model.get("truck", False)
    items = [with_adr_reference(item) for item in model["items"]]
    missing = set(model["missing"])
    for field, label in ADR_FIELDS.items():
        if items and all(item.get(field) for item in items):
            missing.discard(label)
    output = io.BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, topMargin=16 * mm, bottomMargin=18 * mm,
                            leftMargin=16 * mm, rightMargin=16 * mm, title="ADR Testvorschau")
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="AdrSmall", fontName="Helvetica", fontSize=9, leading=12))
    styles.add(ParagraphStyle(name="AdrCenter", parent=styles["AdrSmall"], alignment=TA_CENTER))
    para = lambda value: Paragraph(escape(str(value)), styles["AdrSmall"])
    banner = Table([[Paragraph("<b>TESTVORSCHAU / NICHT FÜR DEN TRANSPORT</b>", styles["AdrCenter"])]],
                   colWidths=[178 * mm])
    banner.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8e9be")),
                                ("TOPPADDING", (0, 0), (-1, -1), 8),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
    title = "ADR Beförderungspapier (Lkw)" if truck else "ADR Beförderungspapier"
    story = [Paragraph(title, styles["Title"]), banner, Spacer(1, 7 * mm)]
    story.extend([
        para("Sendungsnummer: " + model["tracking"]), para("Abfragedatum: " + model["queriedAt"]),
    ])
    if truck:
        story.extend([para(f'Packstücke: {model["packageCount"]} · Paletten: {model["palletCount"]}'),
                      para("Lager: " + (model["warehouse"] or "–"))])
    else:
        story.extend([para("Paket: " + model["package"]), para("Auftrag: " + (model["order"] or "–")),
                      para("Lager / Versandbehälter: " + model["warehouse"] + " / " + model["container"])])
    story.append(Spacer(1, 5 * mm))
    receiver_label = "Empfänger" if truck else "Empfänger (Test: Beförderer)"
    receiver = (Paragraph("<br/>".join(escape(line) for line in model["recipient"].splitlines()), styles["AdrSmall"])
                if truck else para(model["carrier"] or "Beförderername nicht verfügbar"))
    address = Table([[para("Absender"), para(receiver_label)],
                     [Paragraph("Jingdong Development GmbH<br/>"
                                "Marseiller str.16, 477229 Duisburg", styles["AdrSmall"]),
                      receiver]],
                    colWidths=[89 * mm, 89 * mm], rowHeights=[8 * mm, None if truck else 22 * mm])
    address.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), .5, colors.grey),
                                 ("VALIGN", (0, 0), (-1, -1), "TOP"),
                                 ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eaf0f6"))]))
    story.extend([address, Spacer(1, 6 * mm)])
    description_header = Paragraph("UN / Benennung / Klasse<br/>Bef.-Kat. / Gefahrzettel / Tunnel / VG",
                                   styles["AdrSmall"])
    data = [[para("Artikelanzahl")]]
    if not truck:
        data[0].append(para("Art der Verpackung"))
    data[0].extend([description_header, para("Netto (kg)"), para("Punkte")])
    for index, item in enumerate(items):
        description = ", ".join(str(item[k]) for k in ("un", "psn", "class") if item.get(k))
        if item.get("exemptFlag") in (1, "1"):
            description += " (Freistellung bestätigt)"
        reference = " · ".join(f"{name} {item[field]}" for field, name in (
            ("category", "Bef.-Kat."), ("label", "Gefahrzettel"),
            ("tunnelCode", "Tunnel"), ("packingGroup", "VG"),
        ) if item.get(field))
        description_cell = Paragraph(escape(description) + ("<br/>" + escape(reference) if reference else ""),
                                     styles["AdrSmall"])
        row = [para(item["qty"])]
        if not truck:
            row.append(para(PACKAGE_DESCRIPTION if index == 0 else ""))
        row.extend([description_cell, para(display_number(item["netKg"])), para(display_number(item["score"]))])
        data.append(row)
    widths = [23, 109, 23, 23] if truck else [23, 33, 76, 23, 23]
    table = Table(data, colWidths=[width * mm for width in widths], repeatRows=1)
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), .5, colors.grey),
                               ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eaf0f6")),
                               ("TOPPADDING", (0, 0), (-1, -1), 7),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 7)]))
    # Query results cross a JSON boundary, where Decimal values are serialized as strings.
    scores = [nonnegative_decimal(item["score"]) for item in items]
    score = sum(scores, Decimal(0)) if scores and None not in scores else None
    weight_label = "Bruttogewicht der Paletten laut FOP: " if truck else "Paketgewicht laut iWMS: "
    story.extend([table, Spacer(1, 6 * mm), para(weight_label + display_number(model["grossKg"]) + " kg"),
                  para("Punkte laut FOP / Freistellung: " + display_number(score))])
    if any(item.get(field) for item in items for field in ADR_FIELDS):
        story.append(para("Referenzwerte: " + ADR_TABLE["edition"]))
    if missing:
        story.extend([Spacer(1, 7 * mm), Paragraph("Offene Angaben", styles["Heading2"]),
                      para(" · ".join(sorted(missing)))])
    doc.build(story)
    return output.getvalue()



def prepare(payload):
    issues = list(payload.get("issues", []))
    warehouses = {warehouse["warehouse"]: warehouse for warehouse in payload["warehouses"]}
    for group in payload["groups"]:
        candidate_count = len(group["files"])
        ready = []
        for model in group["files"]:
            items, missing = group_goods(model.pop("lines"), payload["masters"])
            required = {"UN-Nummer", "Benennung", "Punkte bzw. Freistellung"}
            if model.get("truck"):
                required.add("Nettogewicht")
            if not items or required.intersection(missing) or any(
                "Gefahrgutstatus ungeklärt" in issue or "Stammdaten fehlen" in issue
                for issue in missing
            ):
                fields = "UN、PSN、危险品标记、豁免或分数"
                if model.get("truck"):
                    fields += "、净重"
                issues.append(model["tracking"] + " 的 " + fields + " 无法核对，未生成 PDF。")
                continue
            if not model.get("truck") and not model["carrier"]:
                missing.append("Name des Beförderers nicht verfügbar")
            model.update(items=items, missing=missing, queriedAt=payload["queriedAt"])
            ready.append(model)
        group["files"] = ready
        for warehouse in group["warehouses"]:
            if warehouse in warehouses:
                counts = warehouses[warehouse]
                counts.update(nonDangerousCount=counts["count"] - candidate_count,
                              reviewCount=candidate_count - len(ready), pdfCount=len(ready))
    return {key: payload[key] for key in ("batch", "warehouses", "groups")} | {"issues": issues}


def zip_files(groups):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for group in groups:
            for model in group["files"]:
                name = model["tracking"] + ".pdf"
                if not model.get("truck"):
                    name = model["warehouse"] + "_" + model["container"] + "/" + name
                archive.writestr(name, make_pdf(model))
    return output.getvalue()


if __name__ == "__main__":
    payload = json.loads(sys.stdin.buffer.read())
    if "masters" in payload:
        result = json.dumps(prepare(payload), ensure_ascii=False, default=str).encode("utf-8")
    elif "file" in payload:
        result = make_pdf(payload["file"])
    else:
        result = zip_files(payload["groups"])
    sys.stdout.buffer.write(result)
