# Servidor compartido de inicio de sesión

Este servidor centraliza el acceso con Google para que no tengas que configurar Google en cada instalación de Anthill. Envía el nombre, el correo y la URL de la foto que Google ha verificado a la instancia de Anthill que inició la sesión. El servidor no almacena datos ni tiene dependencias.

La dirección predeterminada es `https://anthill-login.vercel.app`. Sigue estos pasos solo si project820 te ha autorizado tanto a gestionar tu propio servidor como a realizar los cambios en los archivos indicados en el paso 1.

## Alojamiento en tu propio servidor

1. Si usas otro proveedor de alojamiento en lugar de Vercel, actualiza su nombre en el aviso de privacidad. Elimina `public/google….html`. Es el archivo con el que Google verifica quién controla la dirección predeterminada.
2. En Google Cloud, crea un cliente OAuth de tipo **Aplicación web**. Añade `https://<tu-dominio>/google/callback` a los URI de redireccionamiento autorizados. Usa solo los ámbitos `openid`, `email` y `profile`.
3. Crea un proyecto de Vercel con este repositorio y elige `login` en **Root Directory**. El resto de la configuración está en `vercel.json`.
4. Configura las cuatro variables de entorno en **Production** y despliega. Indica en `LOGIN_CONTACT` el correo de contacto que aparece en el aviso de privacidad. Si lo dejas vacío, la página enlaza al perfil de project820 en GitHub.

| Nombre | Valor |
|---|---|
| `GOOGLE_CLIENT_ID` | ID de cliente terminado en `….apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | Secreto del cliente |
| `LOGIN_SEAL_KEY` | 32 bytes aleatorios codificados en base64url |
| `LOGIN_ORIGIN` | `https://<tu-dominio>`, sin `/` al final |

Genera `LOGIN_SEAL_KEY` con este comando.

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

5. Inicia Anthill con `AFLOW_LOGIN_URL=https://<tu-dominio>`.

Si falta alguno de los cuatro valores obligatorios de la tabla o su formato es incorrecto, el servidor rechaza el inicio de sesión. En ese caso, el registro solo indica los nombres de las variables afectadas. Al cambiar `LOGIN_SEAL_KEY`, tendrás que reiniciar los inicios de sesión en curso y confirmar de nuevo las direcciones que ya habías verificado.

## Probar en tu equipo

Necesitas Node 22.18 o posterior. Escribe los cuatro valores en `.env` y configura `LOGIN_ORIGIN` como `http://localhost:4860`. El archivo `.env` queda fuera del control de versiones.

```sh
cd login
node --env-file=.env start.ts
npm test
```

Si Safari no conserva las cookies del servidor en `http://localhost`, haz la prueba en otro navegador. Puedes iniciar `start.ts` fuera de Vercel del mismo modo. Solo escucha en `127.0.0.1`, así que coloca un proxy HTTPS delante.

Las pruebas usan una simulación de Google y no envían solicitudes por Internet.
