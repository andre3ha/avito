# Проект Avito

###  Схема ветвления

```mermaid
graph TD
    %% Определение узлов с иконками
    LLM[🧠 <b>llm</b><br><i>RAG / LLM часть</i>]
    BACK[⚙️ <b>back</b><br><i>Backend API</i>]
    FRONT[💻 <b>front</b><br><i>Frontend UI</i>]
    
    DEV[🛠 <b>dev</b><br><i>Интеграция и тесты</i>]
    MAIN[🛡 <b>main</b><br><i>Production / Стабильная</i>]
    SERVER[(🚀 <b>Server</b><br><i>Развертывание</i>)]

    %% Связи
    LLM -- "PR (Feature)" --> DEV
    BACK -- "PR (Feature)" --> DEV
    FRONT -- "PR (Feature)" --> DEV
    
    DEV == "PR (Release)" ==> MAIN
    MAIN -. "CI/CD Deploy ??? МБ НЕ НАДО" .-> SERVER

    %% Стили (Цвета и формы)
    classDef feature fill:#e1f5fe,stroke:#0288d1,stroke-width:2px,color:#01579b,rx:10px,ry:10px;
    classDef integration fill:#fff3e0,stroke:#f57c00,stroke-width:2px,color:#e65100,rx:10px,ry:10px;
    classDef prod fill:#e8f5e9,stroke:#388e3c,stroke-width:3px,color:#1b5e20,rx:10px,ry:10px;
    classDef server fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px,color:#4a148c,shape:cylinder;

    %% Применение стилей
    class LLM,BACK,FRONT feature;
    class DEV integration;
    class MAIN prod;
    class SERVER server;