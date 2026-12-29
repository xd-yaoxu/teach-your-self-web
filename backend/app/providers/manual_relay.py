from .base import ProviderRequest, ProviderResponse


def prompt_bundle(req: ProviderRequest):
    hint = "仅返回符合指定结构的 JSON，不加代码围栏。" if req.expect_json else "用中文 Markdown 作答。"
    images = f"\n请同时附上原题图片（共 {len(req.images)} 张）。" if req.images else ""
    return f"【教师角色与要求】\n{req.system_prompt}\n\n【学习任务】\n{req.user_prompt}{images}\n\n【输出格式】\n{hint}"


def invoke(req: ProviderRequest):
    return ProviderResponse("manual_relay", "human-relay", "", manual_relay=True,
                            prompt_bundle=prompt_bundle(req))
