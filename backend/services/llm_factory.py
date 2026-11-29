"""按配置创建 LangChain 聊天模型实例。"""

from langchain_anthropic import ChatAnthropic
from langchain_core.language_models import BaseChatModel
from langchain_openai import ChatOpenAI

from core.config import settings


def get_llm() -> BaseChatModel:
    """按 settings.default_llm_provider 选择 provider，返回聊天模型实例。"""
    provider = settings.default_llm_provider.strip().lower()
    if provider == "anthropic":
        return ChatAnthropic(
            model=settings.default_llm_model,
            api_key=settings.anthropic_api_key or None,
        )
    if provider == "openai":
        return ChatOpenAI(
            model=settings.default_llm_model,
            api_key=settings.openai_api_key or None,
            base_url=settings.openai_base_url or None,
        )
    raise ValueError(f"不支持的 LLM provider：{settings.default_llm_provider}")
