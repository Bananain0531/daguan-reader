"""Verify a synthetic Transight ZIP exported through the native system picker."""
import argparse
import hashlib
import json
import zipfile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_archive(path):
    with zipfile.ZipFile(path) as archive:
        members = archive.namelist()
        require(len(members) == len(set(members)), f"{path}: duplicate ZIP members")
        manifest_bytes = archive.read("manifest.json")
        require(hashlib.sha256(manifest_bytes).hexdigest() ==
                archive.read("manifest.sha256").decode("ascii"), f"{path}: bad manifest digest")
        manifest = json.loads(manifest_bytes)
        require((manifest["format"], manifest["formatVersion"], manifest["schemaVersion"],
                 manifest["textOffsets"]) == ("transight-local-open", 1, 1, "utf16"),
                f"{path}: wrong portable format")
        rows = manifest["records"]
        attachments = manifest["attachments"]
        descriptors = [record["entry"] for record in rows] + attachments
        require(set(members) == {entry["name"] for entry in descriptors} |
                {"manifest.json", "manifest.sha256"} and len(members) == len(descriptors) + 2,
                f"{path}: ZIP entries do not match manifest")
        for entry in descriptors:
            with archive.open(entry["name"]) as payload:
                digest = hashlib.sha256()
                for chunk in iter(lambda: payload.read(1024 * 1024), b""):
                    digest.update(chunk)
                require(digest.hexdigest() == entry["sha256"] and
                        archive.getinfo(entry["name"]).file_size == entry["size"],
                        f"{path}: mismatched payload {entry['name']}")

        def decode(value):
            if not isinstance(value, dict):
                return value
            kind = value["kind"]
            if kind == "object":
                return {key: decode(item) for key, item in value["entries"] if item != {"kind": "undefined"}}
            if kind == "array":
                return [decode(item) for item in value["items"]]
            if kind in {"text", "blob", "bytes", "buffer"}:
                entry = attachments[value["index"]]
                if kind == "text":
                    return json.loads(archive.read(entry["name"]))
                return {"kind": kind, "sha256": entry["sha256"], "size": entry["size"]}
            return value

        records = {row["key"]: (
            {"sha256": row["entry"]["sha256"], "size": row["entry"]["size"]}
            if row["binary"] else decode(json.loads(archive.read(row["entry"]["name"])))
        ) for row in rows}
        require(len(records) == len(rows), f"{path}: duplicate record keys")
        require(not any(key.startswith("ai:profile:") for key in records), f"{path}: private profile exported")
        for key, value in records.items():
            if key.startswith("research:session:"):
                references = [*(value.get("imageMemory") or []), value.get("imageSelection")]
                require(all(not ref or ref in records for ref in references), f"{path}: missing research session attachment")
        return records


def verify(source, target, expected_text=None):
    require(source.keys() <= target.keys(), f"Lost records: {sorted(source.keys() - target.keys())}")
    originals = [key for key in source if key.startswith(("english:file:", "chinese:file:", "research:file:"))]
    require(len(originals) >= 3, "Source fixture must contain an original in each mode")
    require(all(source[key] == target[key] for key in originals), "Original book or PDF bytes changed")
    stable_prefixes = (
        "research:session-image:", "research:translation:", "research:ocr:", "research:visual:",
        "preprocess:batch:", "assist:result:", "ai:ledger:",
    )
    require(all(source[key] == target[key] for key in source if key.startswith(stable_prefixes)),
            "A cached result, research image, or ledger entry changed")
    for key, record in source.items():
        if key.startswith(("english:annotations:", "chinese:state:", "research:paper:")):
            for field in ("annotations", "notes", "highlights"):
                for item in record.get(field, []):
                    # Compare the portable body and anchors. Merge may reissue a
                    # conflicting note's ID or add a new note in the target.
                    omitted = {"id", "createdAt", "updatedAt"}
                    body = {key: value for key, value in item.items() if key not in omitted}
                    require(any(body == {key: value for key, value in candidate.items() if key not in omitted}
                                for candidate in target[key].get(field, [])),
                            f"Missing original {field} in {key}")
        if key.startswith("favorites:"):
            require(record.get("anchor") == target[key].get("anchor"), f"Favorite anchor changed: {key}")
    if expected_text:
        note_records = [value for key, value in target.items()
                        if key.startswith(("english:annotations:", "chinese:state:", "research:paper:"))]
        require(any(expected_text in json.dumps(value, ensure_ascii=False) for value in note_records),
                "The edit made during the round trip was not found")
    return {"records": len(target), "sourceRecords": len(source), "originals": len(originals),
            "retainedResearchImages": sum(key.startswith("research:session-image:") for key in target),
            "editChecked": bool(expected_text)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", help="original synthetic Transight ZIP")
    parser.add_argument("target", help="ZIP exported from the destination app")
    parser.add_argument("--expected-text", help="exact unique note text edited in the destination")
    args = parser.parse_args()
    print(json.dumps(verify(read_archive(args.source), read_archive(args.target), args.expected_text),
                     ensure_ascii=False))
