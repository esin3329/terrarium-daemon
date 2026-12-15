# C# 엔진 일치 검사 (Unity 없이)

서버 폴더에서:

```bash
npm run golden > /tmp/golden.json
dotnet run -c Release --project client-unity/tools/parity -- /tmp/golden.json
```

`failures 0`이 나오면 C# 엔진이 서버 TypeScript 엔진과 똑같이 계산합니다. .NET 8 SDK가 필요합니다.
