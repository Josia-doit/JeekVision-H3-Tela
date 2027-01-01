# -*- coding: utf-8 -*-
"""RefMod 请求模型：参考图 bake / 重命名 / 删除。"""
from pydantic import BaseModel


class RefModBuildReq(BaseModel):
    refs: list[str]
    name: str
    dtype: str = "f16"
    concept: str = ""
    description: str = ""
    retention: str = ""
    mask: str = ""
    frames: int = 0
    size: str = ""
    max_seconds: float = 0.0
    ref_sizes: list[str] = []


class RenameRefModReq(BaseModel):
    old_name: str
    new_name: str


class DeleteRefModReq(BaseModel):
    name: str
