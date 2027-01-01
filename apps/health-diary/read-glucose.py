import json
import math
import re
import sys
from datetime import datetime, timedelta, timezone

try:
    from openpyxl import load_workbook
except ModuleNotFoundError:
    sys.exit("当前 Python 缺少 openpyxl，请安装后重试。")


def timestamp(value):
    if not isinstance(value, datetime):
        text = str(value).strip()
        match = re.match(
            r"^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?)?$",
            text,
        )
        if match:
            year, month, day, hour, minute, second, frac, tz = match.groups()
            iso = f"{year}-{int(month):02d}-{int(day):02d}"
            if hour is not None:
                iso += f"T{int(hour):02d}:{int(minute):02d}:{int(second or 0):02d}"
                if frac is not None:
                    iso += f".{frac}"
                if tz is not None:
                    iso += tz
            value = datetime.fromisoformat(iso)
        else:
            value = datetime.fromisoformat(text)
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone(timedelta(hours=8)))
    return int(value.timestamp() * 1000)


def cell_at(row, index):
    return row[index] if index is not None and index < len(row) else None


def positions(sheet, expected):
    rows = sheet.values
    header = [str(cell).strip() for cell in next(rows, ())]
    if any(column not in header for column in expected):
        raise ValueError(f"工作表「{sheet.title}」缺少所需列")
    return rows, [header.index(column) for column in expected]


def kcal(value):
    """「摄入热量，消耗热量…」列对饮食行是这餐的摄入热量：数值或数字字符串才算，空白、文字、非数值当作没填（None）。"""
    if not isinstance(value, (int, float, str)) or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def read(path):
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        rows, (time_col, value_col) = positions(book["血糖"], ["时间", "血糖值"])
        samples = []
        for row in rows:
            if not any(cell is not None and cell != "" for cell in row):
                continue
            raw_time = cell_at(row, time_col)
            raw_value = cell_at(row, value_col)
            if raw_time is None or raw_value is None:
                raise ValueError("血糖值无效")
            value = float(raw_value)
            if not math.isfinite(value) or value < 0:
                raise ValueError("血糖值无效")
            samples.append([timestamp(raw_time), value])

        exercises = []
        meals = []
        if "事件" in book.sheetnames:
            sheet = book["事件"]
            rows, indexes = positions(sheet, [
                "时间", "类型", "食物名称、药品名称、运动类型",
                "摄入热量，消耗热量，药品剂量，血糖值", "运动结束时间",
            ])
            header = [str(cell).strip() if cell is not None else "" for cell in next(sheet.values, ())]
            # 「时段」列（早餐/午餐/晚餐/加餐）和「事件备注」列（主人手写的食物）只有新版导出才有，旧版文件没有时留空。
            slot_col = header.index("时段") if "时段" in header else None
            note_col = header.index("事件备注") if "事件备注" in header else None
            for row in rows:
                start, kind, name, energy, end = (cell_at(row, index) for index in indexes)
                if not start:
                    continue
                if kind in ("运动", "活动"):
                    exercises.append({
                        "start": timestamp(start),
                        "end": timestamp(end) if end else None,
                        "name": name or "运动",
                        "energy": energy if isinstance(energy, (int, float)) or (isinstance(energy, str) and energy.strip()) else None,
                    })
                elif kind == "饮食":
                    slot = cell_at(row, slot_col)
                    note = cell_at(row, note_col)
                    meals.append({"start": timestamp(start), "slot": str(slot).strip() if slot else "", "note": str(note).strip() if note else "", "energy": kcal(energy)})
        return {"samples": samples, "exercises": exercises, "meals": meals}
    finally:
        book.close()


try:
    print(json.dumps(read(sys.argv[1]), ensure_ascii=False, allow_nan=False))
except (KeyError, ValueError, OSError, IndexError, TypeError) as error:
    sys.exit(str(error))
