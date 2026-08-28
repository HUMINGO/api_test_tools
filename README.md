# API 调试台

一个零第三方依赖的本地接口调试网页。支持维护多条接口配置，并按 Python `requests` 的常用参数组织请求：

- `params`：URL 查询参数
- `headers`：请求头
- `json`：JSON 请求体
- `data`：表单或原始文本请求体
- GET、POST、PUT、PATCH、DELETE、HEAD、OPTIONS
- 一键解析并导入 `After request [...]` 格式的请求日志
- 自动解密响应 JSON 中的 `data` 字段（AES-CBC、PKCS#7、`IV:密文` 格式）

## 启动

```powershell
.\.venv\Scripts\python.exe -m pip install -r .\requirements.txt
.\.venv\Scripts\python.exe .\app.py
```

然后访问 <http://127.0.0.1:9876>。如需更换端口，可使用 `--port 9000`。

接口配置保存在浏览器的 `localStorage` 中，不会上传到其他服务。响应正文最大读取 10 MB，单次请求超时可设置为 1～300 秒。
