# Como aplicar estos cambios (5 minutos)

1. Cerrar el editor/servidor local si esta corriendo.
2. Descomprimir este ZIP DENTRO de la carpeta del proyecto `SendaVerde/`
   y aceptar "Reemplazar archivos" cuando pregunte.
   Quedan reemplazados: web/index.html, web/app.js, web/sw.js, web/style.css,
   web/manifest.json, web/_headers
   Quedan creados: web/vendor/ (Leaflet local), web/icons/ (iconos PWA),
   .gitignore y .gitattributes
3. En la terminal, dentro de SendaVerde/ :

       git rm -r --cached api/sendaverde.db api/__pycache__
       git add -A
       git commit -m "fix: Leaflet local, PWA instalable, zoom accesible, IDs seguros en onclick, .gitignore"
       git push

4. Despues de que se despliegue: abrir el sitio en el celular, recargar fuerte
   (o borrar datos del sitio una vez) para que tome el service worker nuevo v46.
